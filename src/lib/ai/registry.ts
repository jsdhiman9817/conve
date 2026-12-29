import type { AIProviderId } from "@/types/domain";
import { anthropicAdapter } from "./anthropic";
import { AI_PROVIDER_CATALOG, STT_PROVIDER_CATALOG } from "./catalog";
import { geminiAdapter } from "./gemini";
import { createOpenAIAdapter } from "./openai";
import type { AIProviderAdapter } from "./types";

export { AI_PROVIDER_CATALOG, STT_PROVIDER_CATALOG };

const adapters: Record<AIProviderId, AIProviderAdapter> = {
  openai: createOpenAIAdapter("openai"),
  gemini: geminiAdapter,
  anthropic: anthropicAdapter,
  nvidia: createOpenAIAdapter("nvidia", "https://integrate.api.nvidia.com/v1"),
  openai_compatible: createOpenAIAdapter("openai_compatible"),
};

export function getAIAdapter(provider: AIProviderId): AIProviderAdapter {
  const adapter = adapters[provider];
  if (!adapter) {
    throw new Error(`Unsupported AI provider: ${provider}`);
  }
  return adapter;
}

export function getAIProviderMeta(provider: AIProviderId) {
  return AI_PROVIDER_CATALOG.find((p) => p.id === provider);
}
