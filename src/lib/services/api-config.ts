import type { SupabaseClient } from "@supabase/supabase-js";
import { decryptSecret } from "@/lib/crypto/encryption";
import type { AIProviderId, STTProviderId } from "@/types/domain";

export interface ResolvedAICredential {
  provider: AIProviderId;
  apiKey: string;
  model: string;
  baseUrl: string | null;
  source: "user_db" | "server_env";
}

export interface ResolvedSTTCredential {
  provider: STTProviderId;
  apiKey: string | null;
  model: string | null;
  source: "user_db" | "server_env" | "browser_native";
}

function getEnvKeyForProvider(provider: string): string | null {
  switch (provider) {
    case "openai":
    case "openai_realtime":
    case "openai_whisper":
      return process.env.OPENAI_API_KEY?.trim() || null;
    case "gemini":
      return process.env.GEMINI_API_KEY?.trim() || null;
    case "anthropic":
      return process.env.ANTHROPIC_API_KEY?.trim() || null;
    case "nvidia":
      return process.env.NVIDIA_API_KEY?.trim() || null;
    case "deepgram":
      return process.env.DEEPGRAM_API_KEY?.trim() || null;
    case "groq_whisper":
      return process.env.GROQ_API_KEY?.trim() || null;
    default:
      return null;
  }
}

export async function resolveAICredentialCandidates(
  supabase: SupabaseClient,
  userId: string,
  preferredProvider?: AIProviderId | null,
  preferredModel?: string | null
): Promise<ResolvedAICredential[]> {
  const { data: configs } = await supabase
    .from("api_configurations")
    .select("*")
    .eq("user_id", userId)
    .eq("category", "ai")
    .eq("is_active", true);

  const list = (configs ?? []).filter((c) => Boolean(c.encrypted_api_key));
  const orderedRows: typeof list = [];
  const seenProviders = new Set<string>();

  const pushRow = (row: (typeof list)[number] | undefined) => {
    if (!row || seenProviders.has(row.provider)) return;
    seenProviders.add(row.provider);
    orderedRows.push(row);
  };

  if (preferredProvider) {
    pushRow(list.find((c) => c.provider === preferredProvider));
  }
  for (const row of list.filter((c) => c.last_test_status === "connected")) {
    pushRow(row);
  }
  for (const row of list) {
    pushRow(row);
  }

  const results: ResolvedAICredential[] = orderedRows.map((row) => ({
    provider: row.provider as AIProviderId,
    apiKey: decryptSecret(row.encrypted_api_key),
    model:
      (row.provider === preferredProvider ? preferredModel : null) ||
      row.default_model ||
      defaultModelForProvider(row.provider as AIProviderId),
    baseUrl: row.base_url ?? null,
    source: "user_db",
  }));

  const envOrder: AIProviderId[] = preferredProvider
    ? [
        preferredProvider,
        ...(["openai", "gemini", "nvidia", "anthropic"] as AIProviderId[]).filter(
          (p) => p !== preferredProvider
        ),
      ]
    : ["openai", "gemini", "nvidia", "anthropic"];

  for (const prov of envOrder) {
    if (seenProviders.has(prov)) continue;
    const envKey = getEnvKeyForProvider(prov);
    if (envKey) {
      seenProviders.add(prov);
      results.push({
        provider: prov,
        apiKey: envKey,
        model:
          (prov === preferredProvider ? preferredModel : null) ||
          defaultModelForProvider(prov),
        baseUrl: null,
        source: "server_env",
      });
    }
  }

  if (results.length === 0) {
    throw new Error(
      "No active AI API key is configured. Please add and test an AI provider key in API Settings."
    );
  }

  return results;
}

export async function resolveAICredential(
  supabase: SupabaseClient,
  userId: string,
  preferredProvider?: AIProviderId | null,
  preferredModel?: string | null
): Promise<ResolvedAICredential> {
  const candidates = await resolveAICredentialCandidates(
    supabase,
    userId,
    preferredProvider,
    preferredModel
  );
  return candidates[0];
}

export async function resolveEmbeddingCredential(
  supabase: SupabaseClient,
  userId: string
): Promise<{ provider: "openai" | "gemini"; apiKey: string } | null> {
  const { data: configs } = await supabase
    .from("api_configurations")
    .select("provider, encrypted_api_key, is_active")
    .eq("user_id", userId)
    .eq("category", "ai")
    .eq("is_active", true)
    .in("provider", ["openai", "gemini"]);

  for (const provider of ["openai", "gemini"] as const) {
    const row = configs?.find((c) => c.provider === provider && c.encrypted_api_key);
    if (row?.encrypted_api_key) {
      return { provider, apiKey: decryptSecret(row.encrypted_api_key) };
    }
    const envKey = getEnvKeyForProvider(provider);
    if (envKey) {
      return { provider, apiKey: envKey };
    }
  }

  return null;
}

export async function resolveSTTCredential(
  supabase: SupabaseClient,
  userId: string,
  provider: STTProviderId
): Promise<ResolvedSTTCredential> {
  if (provider === "browser_speech") {
    return {
      provider,
      apiKey: null,
      model: null,
      source: "browser_native",
    };
  }

  const { data: row } = await supabase
    .from("api_configurations")
    .select("*")
    .eq("user_id", userId)
    .eq("category", "stt")
    .eq("provider", provider)
    .maybeSingle();

  if (row?.encrypted_api_key) {
    return {
      provider,
      apiKey: decryptSecret(row.encrypted_api_key),
      model: row.default_model ?? null,
      source: "user_db",
    };
  }

  // If OpenAI Realtime/Whisper is selected, also allow reusing the user's OpenAI AI key if configured
  if (provider === "openai_realtime" || provider === "openai_whisper") {
    const { data: openaiAi } = await supabase
      .from("api_configurations")
      .select("encrypted_api_key")
      .eq("user_id", userId)
      .eq("category", "ai")
      .eq("provider", "openai")
      .maybeSingle();

    if (openaiAi?.encrypted_api_key) {
      return {
        provider,
        apiKey: decryptSecret(openaiAi.encrypted_api_key),
        model: null,
        source: "user_db",
      };
    }
  }

  // If Groq Whisper is selected, also allow reusing the user's saved Groq OpenAI-Compatible AI key
  if (provider === "groq_whisper") {
    const { data: groqAi } = await supabase
      .from("api_configurations")
      .select("encrypted_api_key, base_url")
      .eq("user_id", userId)
      .eq("category", "ai")
      .eq("provider", "openai_compatible")
      .maybeSingle();

    if (groqAi?.encrypted_api_key && groqAi.base_url?.includes("groq.com")) {
      return {
        provider,
        apiKey: decryptSecret(groqAi.encrypted_api_key),
        model: "whisper-large-v3-turbo",
        source: "user_db",
      };
    }
  }

  const envKey = getEnvKeyForProvider(provider);
  if (envKey) {
    return {
      provider,
      apiKey: envKey,
      model: provider === "groq_whisper" ? "whisper-large-v3-turbo" : null,
      source: "server_env",
    };
  }

  throw new Error(
    `No API key configured for speech provider "${provider}". Add it in API Settings.`
  );
}

function defaultModelForProvider(provider: AIProviderId): string {
  switch (provider) {
    case "openai":
      return "gpt-4o-mini";
    case "gemini":
      return "gemini-flash-latest";
    case "anthropic":
      return "claude-3-5-haiku-20241022";
    case "nvidia":
      return "meta/llama-3.3-70b-instruct";
    case "openai_compatible":
      return "llama-3.3-70b-versatile";
  }
}
