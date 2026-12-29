import type { AIProviderId } from "@/types/domain";

export interface AIMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface StreamChunk {
  type: "delta" | "done";
  text?: string;
  fullText?: string;
  retryCount?: number;
  usage?: {
    inputTokens?: number;
    outputTokens?: number;
  };
}

export interface AIRequestOptions {
  apiKey: string;
  model: string;
  baseUrl?: string | null;
  messages: AIMessage[];
  temperature?: number;
  maxTokens?: number;
  lowLatency?: boolean;
  timeoutMs?: number;
  maxRetries?: number;
  signal?: AbortSignal;
  onRetry?: (info: { attempt: number; delayMs: number; status: number }) => void;
}

export interface AIConnectionTestResult {
  ok: boolean;
  latencyMs: number;
  message: string;
  resolvedModel?: string;
}

export interface AIProviderAdapter {
  id: AIProviderId;
  streamChat(options: AIRequestOptions): AsyncIterable<StreamChunk>;
  complete(options: AIRequestOptions): Promise<{ text: string }>;
  generateEmbedding?(options: {
    apiKey: string;
    text: string;
    baseUrl?: string | null;
    signal?: AbortSignal;
  }): Promise<number[]>;
  testConnection(options: {
    apiKey: string;
    model: string;
    baseUrl?: string | null;
  }): Promise<AIConnectionTestResult>;
}

export interface AIProviderCatalogItem {
  id: AIProviderId;
  name: string;
  description: string;
  defaultModel: string;
  models: { id: string; label: string; note: string }[];
  supportsEmbeddings: boolean;
  supportsBaseUrl: boolean;
  pricingNote: string;
}
