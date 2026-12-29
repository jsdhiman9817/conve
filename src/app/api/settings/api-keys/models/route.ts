import { NextResponse } from "next/server";
import { z } from "zod";
import { validateCustomBaseUrl } from "@/lib/ai/auto-setup";
import { listGeminiModels } from "@/lib/ai/gemini";
import { decryptSecret } from "@/lib/crypto/encryption";
import { getAuthenticatedContext } from "@/lib/supabase/server";

const requestSchema = z.object({
  provider: z.enum(["openai", "gemini", "anthropic", "nvidia", "openai_compatible"]),
  apiKey: z.string().max(500).optional(),
  baseUrl: z.string().max(300).nullable().optional(),
});

export async function POST(request: Request) {
  const { supabase, user, configured } = await getAuthenticatedContext();
  if (!configured || !supabase) {
    return NextResponse.json({ error: "Supabase not configured." }, { status: 503 });
  }
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = await request.json().catch(() => null);
  const parsed = requestSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  }

  const { provider, apiKey, baseUrl } = parsed.data;
  let effectiveKey = apiKey?.trim() || "";
  let effectiveBaseUrl = baseUrl?.trim() || "";

  if (!effectiveKey) {
    const { data: row } = await supabase
      .from("api_configurations")
      .select("encrypted_api_key, base_url")
      .eq("user_id", user.id)
      .eq("category", "ai")
      .eq("provider", provider)
      .maybeSingle();

    if (row?.encrypted_api_key) {
      effectiveKey = decryptSecret(row.encrypted_api_key);
      effectiveBaseUrl = effectiveBaseUrl || row.base_url || "";
    }
  }

  if (!effectiveKey) {
    return NextResponse.json(
      { error: "Enter or save an API key first to fetch live models." },
      { status: 400 }
    );
  }

  try {
    if (provider === "gemini") {
      const models = await listGeminiModels(effectiveKey);
      return NextResponse.json({ models });
    }

    if (
      provider === "openai" ||
      provider === "nvidia" ||
      provider === "openai_compatible"
    ) {
      const defaultRoot =
        provider === "nvidia"
          ? "https://integrate.api.nvidia.com/v1"
          : "https://api.openai.com/v1";
      const root = effectiveBaseUrl
        ? validateCustomBaseUrl(effectiveBaseUrl)
        : defaultRoot;
      const res = await fetch(`${root}/models`, {
        headers: { Authorization: `Bearer ${effectiveKey}` },
      });
      if (!res.ok) {
        const text = await res.text().catch(() => "");
        return NextResponse.json(
          { error: `HTTP ${res.status}: ${text.slice(0, 160)}` },
          { status: res.status }
        );
      }
      const data = (await res.json()) as { data?: Array<{ id?: string }> };
      const models = (data.data ?? [])
        .map((m) => m.id || "")
        .filter(Boolean)
        .sort();
      return NextResponse.json({ models });
    }

    return NextResponse.json({
      models: ["claude-3-5-haiku-20241022", "claude-sonnet-4-20250514"],
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to fetch models." },
      { status: 500 }
    );
  }
}
