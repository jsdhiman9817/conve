import { listGeminiModels } from "./gemini";
import { getAIAdapter } from "./registry";
import type { AIProviderId } from "@/types/domain";

export type ConnectionStatusCategory =
  | "connected"
  | "invalid_key"
  | "insufficient_quota"
  | "rate_limited"
  | "provider_unavailable"
  | "custom_endpoint_error";

export interface DetectedProviderResult {
  provider: AIProviderId;
  inferredBaseUrl?: string;
}

/**
 * Automatically identifies an AI provider from its API key prefix when unambiguous.
 */
export function detectProviderFromKey(apiKey: string): DetectedProviderResult | null {
  const key = apiKey.trim();
  if (!key) return null;

  if (key.startsWith("AIza")) {
    return { provider: "gemini" };
  }
  if (key.startsWith("sk-ant-")) {
    return { provider: "anthropic" };
  }
  if (key.startsWith("nvapi-")) {
    return { provider: "nvidia" };
  }
  if (key.startsWith("gsk_")) {
    return {
      provider: "openai_compatible",
      inferredBaseUrl: "https://api.groq.com/openai/v1",
    };
  }
  if (key.startsWith("sk-or-")) {
    return {
      provider: "openai_compatible",
      inferredBaseUrl: "https://openrouter.ai/api/v1",
    };
  }
  if (key.startsWith("sk-")) {
    return { provider: "openai" };
  }

  return null;
}

function isBlockedInternalHost(hostname: string): boolean {
  const lower = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (
    lower === "0.0.0.0" ||
    lower === "::" ||
    lower === "metadata.google.internal" ||
    lower.endsWith(".internal")
  ) {
    return true;
  }
  // IPv4 private / link-local ranges (excluding 127.0.0.1 which is explicitly allowed for local Ollama/vLLM)
  const ipv4Match = lower.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4Match) {
    const [, a, b] = ipv4Match.map(Number);
    if (
      a === 10 ||
      a === 0 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168)
    ) {
      return true;
    }
  }
  // IPv6 link-local / unique-local
  if (lower.startsWith("fe80:") || lower.startsWith("fc") || lower.startsWith("fd")) {
    return true;
  }
  return false;
}

export function validateCustomBaseUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim().replace(/\/+$/, "");
  if (!trimmed) {
    throw new Error("A Base URL is required for custom OpenAI-compatible endpoints.");
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error("Custom endpoint error: Enter a valid URL (e.g. https://api.groq.com/openai/v1).");
  }

  const isLocal =
    parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1";
  if (parsed.protocol !== "https:" && !(isLocal && parsed.protocol === "http:")) {
    throw new Error("Custom endpoint error: Endpoint URL must use HTTPS.");
  }
  if (!isLocal && isBlockedInternalHost(parsed.hostname)) {
    throw new Error("Custom endpoint error: Private or link-local network addresses are not allowed.");
  }
  if (parsed.username || parsed.password) {
    throw new Error("Custom endpoint error: URL must not contain embedded credentials.");
  }

  return parsed.toString().replace(/\/+$/, "");
}

const EXCLUDED_MODEL_SUBSTRINGS = [
  "embedding",
  "whisper",
  "tts",
  "dall-e",
  "moderation",
  "transcribe",
  "imagen",
  "veo",
  "aqa",
  "robotics",
  "computer-use",
  "deep-research",
];

function isChatCompatibleModel(id: string): boolean {
  const lower = id.toLowerCase();
  return !EXCLUDED_MODEL_SUBSTRINGS.some((token) => lower.includes(token));
}

const PROVIDER_MODEL_PREFERENCES: Record<AIProviderId, string[]> = {
  openai: [
    "gpt-4o-mini",
    "gpt-4.1-mini",
    "gpt-4o",
    "gpt-4.1",
    "gpt-4-turbo",
  ],
  gemini: [
    "gemini-flash-latest",
    "gemini-3.8-flash",
    "gemini-3.6-flash",
    "gemini-2.5-flash",
    "gemini-pro-latest",
    "gemini-2.0-flash",
  ],
  nvidia: [
    "meta/llama-3.3-70b-instruct",
    "meta/llama-3.1-8b-instruct",
    "mistralai/mistral-small-24b-instruct",
    "qwen/qwen2.5-72b-instruct",
  ],
  anthropic: [
    "claude-3-5-haiku-20241022",
    "claude-sonnet-4-20250514",
  ],
  openai_compatible: [
    "llama-3.3-70b-versatile",
    "llama-3.1-8b-instant",
    "openai/gpt-4o-mini",
    "meta/llama-3.3-70b-instruct",
  ],
};

export function selectOptimalModel(
  provider: AIProviderId,
  availableModels: string[]
): string {
  const preferences = PROVIDER_MODEL_PREFERENCES[provider] ?? [];
  const filtered = availableModels.filter(isChatCompatibleModel);

  if (filtered.length > 0) {
    for (const preferred of preferences) {
      const exact = filtered.find((m) => m === preferred);
      if (exact) return exact;
    }
    if (provider === "gemini") {
      const flash = filtered.find((m) => m.includes("flash") && !m.includes("image"));
      if (flash) return flash;
      const pro = filtered.find((m) => m.includes("pro") && !m.includes("image"));
      if (pro) return pro;
    }
    if (provider === "openai") {
      const mini = filtered.find((m) => m.includes("gpt-4") && m.includes("mini"));
      if (mini) return mini;
      const gpt = filtered.find((m) => m.startsWith("gpt-4") || m.startsWith("gpt-5"));
      if (gpt) return gpt;
    }
    if (provider === "nvidia") {
      const instruct = filtered.find((m) => m.includes("instruct"));
      if (instruct) return instruct;
    }
    return filtered[0];
  }

  return preferences[0] ?? "gpt-4o-mini";
}

/**
 * Selects a verified fast sibling model from the same provider for Stage A
 * Instant Response Preview without switching incompatible custom/OpenRouter models.
 */
export function selectFastDraftModel(
  provider: AIProviderId,
  configuredModel: string,
  baseUrl?: string | null
): string {
  switch (provider) {
    case "openai":
      if (configuredModel === "gpt-4.1") return "gpt-4.1-mini";
      if (configuredModel === "gpt-4o" || configuredModel === "gpt-4-turbo") {
        return "gpt-4o-mini";
      }
      return configuredModel;
    case "gemini":
      if (configuredModel.includes("pro")) return "gemini-flash-latest";
      return configuredModel;
    case "anthropic":
      if (configuredModel.includes("sonnet") || configuredModel.includes("opus")) {
        return "claude-3-5-haiku-20241022";
      }
      return configuredModel;
    case "nvidia":
      if (configuredModel === "meta/llama-3.3-70b-instruct") {
        return "meta/llama-3.1-8b-instruct";
      }
      return configuredModel;
    case "openai_compatible":
      if (
        baseUrl?.includes("groq.com") &&
        configuredModel === "llama-3.3-70b-versatile"
      ) {
        return "llama-3.1-8b-instant";
      }
      return configuredModel;
  }
}

export async function fetchSupportedModels(
  provider: AIProviderId,
  apiKey: string,
  baseUrl?: string | null
): Promise<string[]> {
  if (provider === "gemini") {
    return listGeminiModels(apiKey);
  }

  if (provider === "anthropic") {
    return PROVIDER_MODEL_PREFERENCES.anthropic;
  }

  const defaultRoot =
    provider === "nvidia"
      ? "https://integrate.api.nvidia.com/v1"
      : "https://api.openai.com/v1";
  const root = (baseUrl?.trim() || defaultRoot).replace(/\/+$/, "");

  const res = await fetch(`${root}/models`, {
    headers: { Authorization: `Bearer ${apiKey}` },
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    throw new Error(`HTTP ${res.status}: ${errText.slice(0, 200) || res.statusText}`);
  }

  const data = (await res.json()) as { data?: Array<{ id?: string }> };
  return (data.data ?? []).map((m) => m.id || "").filter(Boolean);
}

export function classifyConnectionMessage(
  rawMessage: string,
  isCustomEndpoint: boolean
): { status: ConnectionStatusCategory; message: string } {
  const lower = rawMessage.toLowerCase();

  if (
    lower.includes("401") ||
    lower.includes("403") ||
    lower.includes("invalid_api_key") ||
    lower.includes("api key not valid") ||
    lower.includes("api_key_invalid") ||
    lower.includes("incorrect api key") ||
    lower.includes("authentication_error") ||
    lower.includes("unauthorized")
  ) {
    return {
      status: "invalid_key",
      message: "Invalid API key.",
    };
  }

  if (
    lower.includes("insufficient_quota") ||
    lower.includes("exceeded your current quota") ||
    lower.includes("credit balance") ||
    lower.includes("billing") ||
    lower.includes("payment required") ||
    lower.includes("402")
  ) {
    return {
      status: "insufficient_quota",
      message: "Insufficient quota.",
    };
  }

  if (lower.includes("429") || lower.includes("rate limit") || lower.includes("too many requests")) {
    return {
      status: "rate_limited",
      message: "Rate limit reached.",
    };
  }

  if (
    isCustomEndpoint &&
    (lower.includes("enotfound") ||
      lower.includes("econnrefused") ||
      lower.includes("fetch failed") ||
      lower.includes("404") ||
      lower.includes("custom endpoint"))
  ) {
    return {
      status: "custom_endpoint_error",
      message: "Custom endpoint error.",
    };
  }

  if (
    lower.includes("500") ||
    lower.includes("502") ||
    lower.includes("503") ||
    lower.includes("504") ||
    lower.includes("overloaded") ||
    lower.includes("unavailable") ||
    lower.includes("fetch failed") ||
    lower.includes("network")
  ) {
    return {
      status: "provider_unavailable",
      message: "Provider unavailable.",
    };
  }

  return {
    status: isCustomEndpoint ? "custom_endpoint_error" : "provider_unavailable",
    message: rawMessage || "Provider unavailable.",
  };
}

export async function verifyAndConfigureAIProvider(params: {
  provider: AIProviderId;
  apiKey: string;
  baseUrl?: string | null;
}): Promise<{
  ok: boolean;
  status: ConnectionStatusCategory;
  message: string;
  selectedModel: string;
  resolvedBaseUrl: string | null;
  streamingSupported: boolean;
  latencyMs: number;
}> {
  const { provider, apiKey } = params;
  const isCustom = provider === "openai_compatible";
  const resolvedBaseUrl = isCustom
    ? validateCustomBaseUrl(params.baseUrl || "")
    : null;

  let availableModels: string[] = [];
  try {
    availableModels = await fetchSupportedModels(provider, apiKey, resolvedBaseUrl);
  } catch (err) {
    const raw = err instanceof Error ? err.message : "";
    const classified = classifyConnectionMessage(raw, isCustom);
    // If listing failed due to auth/quota/custom endpoint, surface immediately
    if (
      classified.status === "invalid_key" ||
      classified.status === "insufficient_quota" ||
      classified.status === "rate_limited" ||
      classified.status === "custom_endpoint_error"
    ) {
      return {
        ok: false,
        status: classified.status,
        message: classified.message,
        selectedModel: selectOptimalModel(provider, []),
        resolvedBaseUrl,
        streamingSupported: true,
        latencyMs: 0,
      };
    }
    // Otherwise fall back to maintained internal provider model list and still run live test
    availableModels = [];
  }

  const candidateModel = selectOptimalModel(provider, availableModels);
  const adapter = getAIAdapter(provider);
  const started = Date.now();

  try {
    // Perform real streaming probe to verify both credentials and SSE streaming support
    let gotToken = false;
    for await (const chunk of adapter.streamChat({
      apiKey,
      model: candidateModel,
      baseUrl: resolvedBaseUrl,
      messages: [{ role: "user", content: "Reply with OK." }],
      temperature: 0,
      maxTokens: 5,
    })) {
      if (chunk.type === "delta" && chunk.text) {
        gotToken = true;
        break;
      }
      if (chunk.type === "done") {
        gotToken = true;
        break;
      }
    }

    const latencyMs = Date.now() - started;
    if (!gotToken) {
      const testRes = await adapter.testConnection({
        apiKey,
        model: candidateModel,
        baseUrl: resolvedBaseUrl,
      });
      if (!testRes.ok) {
        const classified = classifyConnectionMessage(testRes.message, isCustom);
        return {
          ok: false,
          status: classified.status,
          message: classified.message,
          selectedModel: candidateModel,
          resolvedBaseUrl,
          streamingSupported: false,
          latencyMs: testRes.latencyMs,
        };
      }
      return {
        ok: true,
        status: "connected",
        message: "Connected successfully.",
        selectedModel: candidateModel,
        resolvedBaseUrl,
        streamingSupported: false,
        latencyMs: testRes.latencyMs,
      };
    }

    return {
      ok: true,
      status: "connected",
      message: "Connected successfully.",
      selectedModel: candidateModel,
      resolvedBaseUrl,
      streamingSupported: true,
      latencyMs,
    };
  } catch (err) {
    const raw = err instanceof Error ? err.message : "Provider unavailable.";
    const classified = classifyConnectionMessage(raw, isCustom);
    return {
      ok: false,
      status: classified.status,
      message: classified.message,
      selectedModel: candidateModel,
      resolvedBaseUrl,
      streamingSupported: false,
      latencyMs: Date.now() - started,
    };
  }
}
