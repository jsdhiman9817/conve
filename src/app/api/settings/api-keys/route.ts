import { NextResponse } from "next/server";
import { z } from "zod";
import { validateCustomBaseUrl } from "@/lib/ai/auto-setup";
import { encryptSecret, maskApiKey } from "@/lib/crypto/encryption";
import { invalidateCredentialCache } from "@/lib/live/context-cache";
import { getAuthenticatedContext } from "@/lib/supabase/server";

const upsertSchema = z.object({
  category: z.enum(["ai", "stt"]),
  provider: z.string().min(2).max(50),
  label: z.string().max(80).nullable().optional(),
  apiKey: z.string().max(500).optional(),
  baseUrl: z.string().url().max(300).nullable().optional().or(z.literal("")),
  defaultModel: z.string().max(120).nullable().optional(),
  isActive: z.boolean().optional(),
});

const deleteSchema = z.object({
  category: z.enum(["ai", "stt"]),
  provider: z.string().min(2).max(50),
});

export async function GET() {
  const { supabase, user, configured } = await getAuthenticatedContext();
  if (!configured || !supabase) {
    return NextResponse.json({ error: "Supabase not configured." }, { status: 503 });
  }
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { data, error } = await supabase
    .from("api_configurations")
    .select(
      "id, category, provider, label, key_preview, base_url, default_model, is_active, last_test_status, last_test_message, last_tested_at, updated_at"
    )
    .eq("user_id", user.id)
    .order("category", { ascending: true });

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  const configurations = (data ?? []).map((row) => ({
    ...row,
    has_key: Boolean(row.key_preview),
  }));

  return NextResponse.json({ configurations });
}

export async function POST(request: Request) {
  const { supabase, user, configured } = await getAuthenticatedContext();
  if (!configured || !supabase) {
    return NextResponse.json({ error: "Supabase not configured." }, { status: 503 });
  }
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = await request.json().catch(() => null);
  const parsed = upsertSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid API configuration.", details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const { category, provider, label, apiKey, baseUrl, defaultModel, isActive } =
    parsed.data;

  const { data: existing } = await supabase
    .from("api_configurations")
    .select("id, encrypted_api_key, key_preview")
    .eq("user_id", user.id)
    .eq("category", category)
    .eq("provider", provider)
    .maybeSingle();

  let encryptedKey = existing?.encrypted_api_key ?? null;
  let keyPreview = existing?.key_preview ?? null;

  if (apiKey && apiKey.trim().length > 0) {
    try {
      encryptedKey = encryptSecret(apiKey.trim());
      keyPreview = maskApiKey(apiKey.trim());
    } catch (err) {
      return NextResponse.json(
        {
          error:
            err instanceof Error
              ? err.message
              : "Failed to encrypt API key on server.",
        },
        { status: 500 }
      );
    }
  }

  if (provider !== "browser_speech" && !encryptedKey) {
    return NextResponse.json(
      { error: "An API key is required for this provider." },
      { status: 400 }
    );
  }

  let validatedBaseUrl: string | null = null;
  if (baseUrl && baseUrl.trim()) {
    try {
      validatedBaseUrl = validateCustomBaseUrl(baseUrl);
    } catch (err) {
      return NextResponse.json(
        { error: err instanceof Error ? err.message : "Invalid base URL." },
        { status: 400 }
      );
    }
  }

  const { data, error } = await supabase
    .from("api_configurations")
    .upsert(
      {
        user_id: user.id,
        category,
        provider,
        label: label ?? null,
        encrypted_api_key: encryptedKey,
        key_preview: keyPreview,
        base_url: validatedBaseUrl,
        default_model: defaultModel ?? null,
        is_active: isActive ?? true,
        ...(apiKey && apiKey.trim()
          ? { last_test_status: "untested", last_test_message: null }
          : {}),
      },
      { onConflict: "user_id,category,provider" }
    )
    .select(
      "id, category, provider, label, key_preview, base_url, default_model, is_active, last_test_status, last_test_message, last_tested_at, updated_at"
    )
    .single();

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  invalidateCredentialCache(user.id);
  return NextResponse.json({
    configuration: { ...data, has_key: Boolean(data.key_preview) },
  });
}

export async function DELETE(request: Request) {
  const { supabase, user, configured } = await getAuthenticatedContext();
  if (!configured || !supabase) {
    return NextResponse.json({ error: "Supabase not configured." }, { status: 503 });
  }
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = await request.json().catch(() => null);
  const parsed = deleteSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid delete payload." }, { status: 400 });
  }

  const { error } = await supabase
    .from("api_configurations")
    .delete()
    .eq("user_id", user.id)
    .eq("category", parsed.data.category)
    .eq("provider", parsed.data.provider);

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  invalidateCredentialCache(user.id);
  return NextResponse.json({ ok: true });
}
