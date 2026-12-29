import { NextResponse } from "next/server";
import { z } from "zod";
import { validateCustomBaseUrl } from "@/lib/ai/auto-setup";
import { getAIAdapter } from "@/lib/ai/registry";
import { decryptSecret } from "@/lib/crypto/encryption";
import { checkRateLimit } from "@/lib/security/rate-limit";
import { getAuthenticatedContext } from "@/lib/supabase/server";
import type { AIProviderId } from "@/types/domain";

const testSchema = z.object({
  category: z.enum(["ai", "stt"]),
  provider: z.string().min(2).max(50),
  apiKey: z.string().max(500).optional(),
  model: z.string().max(120).optional(),
  baseUrl: z.string().max(300).nullable().optional(),
});

async function testDeepgramKey(apiKey: string) {
  const started = Date.now();
  try {
    const res = await fetch("https://api.deepgram.com/v1/projects", {
      headers: { Authorization: `Token ${apiKey}` },
    });
    const latencyMs = Date.now() - started;
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      return {
        ok: false,
        latencyMs,
        message: `Deepgram HTTP ${res.status}: ${text.slice(0, 160) || res.statusText}`,
      };
    }
    return {
      ok: true,
      latencyMs,
      message: `Deepgram key verified (${latencyMs} ms)`,
    };
  } catch (err) {
    return {
      ok: false,
      latencyMs: Date.now() - started,
      message: err instanceof Error ? err.message : "Network error testing Deepgram.",
    };
  }
}

async function testOpenAIKeyOnly(apiKey: string) {
  const started = Date.now();
  try {
    const res = await fetch("https://api.openai.com/v1/models", {
      headers: { Authorization: `Bearer ${apiKey}` },
    });
    const latencyMs = Date.now() - started;
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      return {
        ok: false,
        latencyMs,
        message: `OpenAI HTTP ${res.status}: ${text.slice(0, 160) || res.statusText}`,
      };
    }
    return {
      ok: true,
      latencyMs,
      message: `OpenAI STT credential verified (${latencyMs} ms)`,
    };
  } catch (err) {
    return {
      ok: false,
      latencyMs: Date.now() - started,
      message: err instanceof Error ? err.message : "Network error testing OpenAI.",
    };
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

  const limit = checkRateLimit(`api-test:${user.id}`, 15, 60_000);
  if (!limit.allowed) {
    return NextResponse.json(
      { error: `Too many connection tests. Try again in ${limit.retryAfterSec}s.` },
      { status: 429 }
    );
  }

  const body = await request.json().catch(() => null);
  const parsed = testSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid test request." }, { status: 400 });
  }

  const { category, provider, apiKey, model, baseUrl } = parsed.data;

  if (category === "stt" && provider === "browser_speech") {
    return NextResponse.json({
      ok: true,
      latencyMs: 0,
      message: "Browser Web Speech API runs client-side (Chrome/Edge supported).",
    });
  }

  let effectiveKey = apiKey?.trim() || "";
  let savedBaseUrl = baseUrl ?? null;
  let savedModel = model ?? null;

  if (!effectiveKey) {
    const { data: row } = await supabase
      .from("api_configurations")
      .select("encrypted_api_key, base_url, default_model")
      .eq("user_id", user.id)
      .eq("category", category)
      .eq("provider", provider)
      .maybeSingle();

    if (row?.encrypted_api_key) {
      effectiveKey = decryptSecret(row.encrypted_api_key);
      savedBaseUrl = savedBaseUrl || row.base_url;
      savedModel = savedModel || row.default_model;
    }
  }

  if (!effectiveKey) {
    return NextResponse.json(
      { ok: false, message: "No API key provided or saved for this provider." },
      { status: 400 }
    );
  }

  let result: { ok: boolean; latencyMs: number; message: string };

  if (category === "ai") {
    if (savedBaseUrl && savedBaseUrl.trim()) {
      try {
        savedBaseUrl = validateCustomBaseUrl(savedBaseUrl);
      } catch (err) {
        return NextResponse.json(
          { ok: false, latencyMs: 0, message: err instanceof Error ? err.message : "Invalid base URL." },
          { status: 400 }
        );
      }
    }
    const adapter = getAIAdapter(provider as AIProviderId);
    const defaultModels: Record<AIProviderId, string> = {
      openai: "gpt-4o-mini",
      gemini: "gemini-flash-latest",
      anthropic: "claude-3-5-haiku-20241022",
      nvidia: "meta/llama-3.3-70b-instruct",
      openai_compatible: "llama-3.3-70b-versatile",
    };
    result = await adapter.testConnection({
      apiKey: effectiveKey,
      model: savedModel || defaultModels[provider as AIProviderId],
      baseUrl: savedBaseUrl,
    });
  } else if (provider === "deepgram") {
    result = await testDeepgramKey(effectiveKey);
  } else if (provider === "groq_whisper") {
    const started = Date.now();
    try {
      const res = await fetch("https://api.groq.com/openai/v1/models", {
        headers: { Authorization: `Bearer ${effectiveKey}` },
      });
      const latencyMs = Date.now() - started;
      if (!res.ok) {
        const text = await res.text().catch(() => "");
        result = {
          ok: false,
          latencyMs,
          message: `Groq HTTP ${res.status}: ${text.slice(0, 160) || res.statusText}`,
        };
      } else {
        result = {
          ok: true,
          latencyMs,
          message: `Groq Whisper credential verified (${latencyMs} ms)`,
        };
      }
    } catch (err) {
      result = {
        ok: false,
        latencyMs: Date.now() - started,
        message: err instanceof Error ? err.message : "Network error testing Groq.",
      };
    }
  } else {
    result = await testOpenAIKeyOnly(effectiveKey);
  }

  await supabase
    .from("api_configurations")
    .update({
      last_test_status: result.ok ? "connected" : "error",
      last_test_message: result.message,
      last_tested_at: new Date().toISOString(),
    })
    .eq("user_id", user.id)
    .eq("category", category)
    .eq("provider", provider);

  return NextResponse.json(result);
}
