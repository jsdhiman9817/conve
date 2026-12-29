import { NextResponse } from "next/server";
import { z } from "zod";
import {
  classifyConnectionMessage,
  detectProviderFromKey,
  verifyAndConfigureAIProvider,
} from "@/lib/ai/auto-setup";
import { decryptSecret, encryptSecret, maskApiKey } from "@/lib/crypto/encryption";
import { invalidateCredentialCache } from "@/lib/live/context-cache";
import { checkRateLimit } from "@/lib/security/rate-limit";
import { getAuthenticatedContext } from "@/lib/supabase/server";
import type { AIProviderId } from "@/types/domain";

const connectSchema = z.object({
  category: z.enum(["ai", "stt"]),
  provider: z.string().min(2).max(50), // "auto" or explicit provider ID
  apiKey: z.string().max(500).optional(),
  baseUrl: z.string().max(300).nullable().optional(),
});

async function verifySTTProvider(provider: string, apiKey: string | null) {
  const started = Date.now();
  if (provider === "browser_speech") {
    return {
      ok: true,
      message: "Connected successfully.",
      latencyMs: 0,
    };
  }
  if (!apiKey) {
    return {
      ok: false,
      message: "Invalid API key.",
      latencyMs: 0,
    };
  }

  try {
    if (provider === "deepgram") {
      const res = await fetch("https://api.deepgram.com/v1/projects", {
        headers: { Authorization: `Token ${apiKey}` },
      });
      const latencyMs = Date.now() - started;
      if (!res.ok) {
        const text = await res.text().catch(() => "");
        const classified = classifyConnectionMessage(
          `HTTP ${res.status}: ${text}`,
          false
        );
        return { ok: false, message: classified.message, latencyMs };
      }
      return { ok: true, message: "Connected successfully.", latencyMs };
    }

    if (provider === "groq_whisper") {
      const res = await fetch("https://api.groq.com/openai/v1/models", {
        headers: { Authorization: `Bearer ${apiKey}` },
      });
      const latencyMs = Date.now() - started;
      if (!res.ok) {
        const text = await res.text().catch(() => "");
        const classified = classifyConnectionMessage(
          `HTTP ${res.status}: ${text}`,
          false
        );
        return { ok: false, message: classified.message, latencyMs };
      }
      return { ok: true, message: "Connected successfully.", latencyMs };
    }

    // openai_realtime or openai_whisper
    const res = await fetch("https://api.openai.com/v1/models", {
      headers: { Authorization: `Bearer ${apiKey}` },
    });
    const latencyMs = Date.now() - started;
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      const classified = classifyConnectionMessage(
        `HTTP ${res.status}: ${text}`,
        false
      );
      return { ok: false, message: classified.message, latencyMs };
    }
    return { ok: true, message: "Connected successfully.", latencyMs };
  } catch (err) {
    const classified = classifyConnectionMessage(
      err instanceof Error ? err.message : "Provider unavailable.",
      false
    );
    return { ok: false, message: classified.message, latencyMs: Date.now() - started };
  }
}

export async function POST(request: Request) {
  const { supabase, user, configured } = await getAuthenticatedContext();
  if (!configured || !supabase) {
    return NextResponse.json({ error: "Supabase not configured." }, { status: 503 });
  }
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const limit = checkRateLimit(`api-connect:${user.id}`, 15, 60_000);
  if (!limit.allowed) {
    return NextResponse.json(
      { ok: false, message: "Rate limit reached." },
      { status: 429 }
    );
  }

  const body = await request.json().catch(() => null);
  const parsed = connectSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { ok: false, message: "Invalid connection request." },
      { status: 400 }
    );
  }

  const { category, apiKey, baseUrl } = parsed.data;
  let targetProvider = parsed.data.provider;
  let effectiveBaseUrl = baseUrl?.trim() || null;

  if (category === "ai") {
    const rawKey = apiKey?.trim() || "";

    if (targetProvider === "auto") {
      if (!rawKey) {
        return NextResponse.json(
          { ok: false, message: "Enter an API key to detect the provider automatically." },
          { status: 400 }
        );
      }
      const detected = detectProviderFromKey(rawKey);
      if (!detected) {
        return NextResponse.json(
          {
            ok: false,
            message:
              "Could not auto-identify this API key format. Please select your provider from the dropdown.",
          },
          { status: 400 }
        );
      }
      targetProvider = detected.provider;
      if (!effectiveBaseUrl && detected.inferredBaseUrl) {
        effectiveBaseUrl = detected.inferredBaseUrl;
      }
    }

    const validAiProviders = new Set([
      "openai",
      "gemini",
      "anthropic",
      "nvidia",
      "openai_compatible",
    ]);
    if (!validAiProviders.has(targetProvider)) {
      return NextResponse.json(
        { ok: false, message: "Unsupported AI provider selected." },
        { status: 400 }
      );
    }

    let effectiveKey = rawKey;
    if (!effectiveKey) {
      const { data: existing } = await supabase
        .from("api_configurations")
        .select("encrypted_api_key, base_url")
        .eq("user_id", user.id)
        .eq("category", "ai")
        .eq("provider", targetProvider)
        .maybeSingle();

      if (existing?.encrypted_api_key) {
        effectiveKey = decryptSecret(existing.encrypted_api_key);
        effectiveBaseUrl = effectiveBaseUrl || existing.base_url || null;
      }
    }

    if (!effectiveKey) {
      return NextResponse.json(
        { ok: false, message: "Please enter your API key." },
        { status: 400 }
      );
    }

    let verification;
    try {
      verification = await verifyAndConfigureAIProvider({
        provider: targetProvider as AIProviderId,
        apiKey: effectiveKey,
        baseUrl: effectiveBaseUrl,
      });
    } catch (err) {
      return NextResponse.json(
        {
          ok: false,
          status: "custom_endpoint_error",
          message:
            err instanceof Error ? err.message : "Custom endpoint error.",
        },
        { status: 400 }
      );
    }

    if (!verification.ok) {
      // Update existing saved record's status if we were re-testing it
      if (!rawKey) {
        await supabase
          .from("api_configurations")
          .update({
            last_test_status: "error",
            last_test_message: verification.message,
            last_tested_at: new Date().toISOString(),
          })
          .eq("user_id", user.id)
          .eq("category", "ai")
          .eq("provider", targetProvider);
      }
      return NextResponse.json(
        {
          ok: false,
          provider: targetProvider,
          status: verification.status,
          message: verification.message,
        },
        { status: 200 }
      );
    }

    // Validated! Encrypt & save working configuration automatically
    const encryptedKey = encryptSecret(effectiveKey);
    const keyPreview = maskApiKey(effectiveKey);

    const { data: savedConfig, error: saveError } = await supabase
      .from("api_configurations")
      .upsert(
        {
          user_id: user.id,
          category: "ai",
          provider: targetProvider,
          encrypted_api_key: encryptedKey,
          key_preview: keyPreview,
          base_url: verification.resolvedBaseUrl,
          default_model: verification.selectedModel,
          is_active: true,
          last_test_status: "connected",
          last_test_message: verification.message,
          last_tested_at: new Date().toISOString(),
        },
        { onConflict: "user_id,category,provider" }
      )
      .select(
        "id, category, provider, label, key_preview, base_url, default_model, is_active, last_test_status, last_test_message, last_tested_at, updated_at"
      )
      .single();

    if (saveError) {
      return NextResponse.json(
        { ok: false, message: saveError.message },
        { status: 500 }
      );
    }

    invalidateCredentialCache(user.id);

    // Automatically set user's default AI provider/model if not yet set or updating
    await supabase
      .from("user_settings")
      .upsert(
        {
          user_id: user.id,
          default_ai_provider: targetProvider,
          default_ai_model: verification.selectedModel,
        },
        { onConflict: "user_id" }
      );

    return NextResponse.json({
      ok: true,
      provider: targetProvider,
      status: "connected",
      message: verification.message,
      latencyMs: verification.latencyMs,
      configuration: { ...savedConfig, has_key: true },
    });
  }

  // Speech Recognition (STT) automatic setup
  let effectiveSttKey = apiKey?.trim() || "";
  if (targetProvider !== "browser_speech" && !effectiveSttKey) {
    const { data: existingStt } = await supabase
      .from("api_configurations")
      .select("encrypted_api_key")
      .eq("user_id", user.id)
      .eq("category", "stt")
      .eq("provider", targetProvider)
      .maybeSingle();

    if (existingStt?.encrypted_api_key) {
      effectiveSttKey = decryptSecret(existingStt.encrypted_api_key);
    } else if (
      targetProvider === "openai_realtime" ||
      targetProvider === "openai_whisper"
    ) {
      const { data: openaiAi } = await supabase
        .from("api_configurations")
        .select("encrypted_api_key")
        .eq("user_id", user.id)
        .eq("category", "ai")
        .eq("provider", "openai")
        .maybeSingle();
      if (openaiAi?.encrypted_api_key) {
        effectiveSttKey = decryptSecret(openaiAi.encrypted_api_key);
      }
    } else if (targetProvider === "groq_whisper") {
      const { data: groqAi } = await supabase
        .from("api_configurations")
        .select("encrypted_api_key, base_url")
        .eq("user_id", user.id)
        .eq("category", "ai")
        .eq("provider", "openai_compatible")
        .maybeSingle();
      if (groqAi?.encrypted_api_key && groqAi.base_url?.includes("groq.com")) {
        effectiveSttKey = decryptSecret(groqAi.encrypted_api_key);
      }
    }
  }

  const sttResult = await verifySTTProvider(
    targetProvider,
    targetProvider === "browser_speech" ? null : effectiveSttKey || null
  );

  if (!sttResult.ok) {
    return NextResponse.json({
      ok: false,
      provider: targetProvider,
      message: sttResult.message,
    });
  }

  if (targetProvider === "browser_speech") {
    await supabase
      .from("user_settings")
      .upsert(
        { user_id: user.id, default_stt_provider: "browser_speech" },
        { onConflict: "user_id" }
      );
    return NextResponse.json({
      ok: true,
      provider: targetProvider,
      message: sttResult.message,
    });
  }

  const { data: savedStt, error: sttErr } = await supabase
    .from("api_configurations")
    .upsert(
      {
        user_id: user.id,
        category: "stt",
        provider: targetProvider,
        encrypted_api_key: encryptSecret(effectiveSttKey),
        key_preview: maskApiKey(effectiveSttKey),
        is_active: true,
        last_test_status: "connected",
        last_test_message: sttResult.message,
        last_tested_at: new Date().toISOString(),
      },
      { onConflict: "user_id,category,provider" }
    )
    .select(
      "id, category, provider, label, key_preview, base_url, default_model, is_active, last_test_status, last_test_message, last_tested_at, updated_at"
    )
    .single();

  if (sttErr) {
    return NextResponse.json({ ok: false, message: sttErr.message }, { status: 500 });
  }

  await supabase
    .from("user_settings")
    .upsert(
      { user_id: user.id, default_stt_provider: targetProvider },
      { onConflict: "user_id" }
    );

  return NextResponse.json({
    ok: true,
    provider: targetProvider,
    message: sttResult.message,
    latencyMs: sttResult.latencyMs,
    configuration: { ...savedStt, has_key: true },
  });
}
