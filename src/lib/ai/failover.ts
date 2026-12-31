import { selectFastDraftModel } from "@/lib/ai/auto-setup";
import { getAIAdapter } from "@/lib/ai/registry";
import type { AIMessage, StreamChunk } from "@/lib/ai/types";
import {
  clearCredentialCooldown,
  markCredentialCooldown,
} from "@/lib/live/context-cache";
import type { ResolvedAICredential } from "@/lib/services/api-config";

export interface FailoverInfo {
  fromProvider: string;
  toProvider: string;
  reason: string;
}

export async function* streamWithFailover(params: {
  candidates: ResolvedAICredential[];
  userId: string;
  messages: AIMessage[];
  temperature?: number;
  maxTokens?: number;
  signal?: AbortSignal;
  lowLatency?: boolean;
  timeoutMs?: number;
  isFastDraft?: boolean;
  onRetry?: (info: { attempt: number; delayMs: number; status: number }) => void;
  onFailover?: (info: FailoverInfo) => void;
}): AsyncGenerator<StreamChunk & { credentialUsed?: ResolvedAICredential }> {
  const list = params.candidates;
  let lastErr: Error | null = null;

  for (let i = 0; i < list.length; i++) {
    const cred = list[i];
    const hasNext = i < list.length - 1;
    const adapter = getAIAdapter(cred.provider);
    const model = params.isFastDraft
      ? selectFastDraftModel(cred.provider, cred.model, cred.baseUrl)
      : cred.model;

    let emittedAnyText = false;

    try {
      for await (const chunk of adapter.streamChat({
        apiKey: cred.apiKey,
        model,
        baseUrl: cred.baseUrl,
        messages: params.messages,
        temperature: params.temperature,
        maxTokens: params.maxTokens,
        signal: params.signal,
        lowLatency: params.lowLatency,
        // Skip slow backoff retries and tight-cap timeouts when a backup provider is ready
        timeoutMs: hasNext
          ? Math.min(params.timeoutMs ?? 8000, params.lowLatency ? 3200 : 6500)
          : params.timeoutMs,
        maxRetries: hasNext ? 0 : 1,
        onRetry: params.onRetry,
      })) {
        if (chunk.type === "delta" && chunk.text) {
          emittedAnyText = true;
        }
        yield { ...chunk, credentialUsed: cred };
      }

      clearCredentialCooldown(params.userId, cred.provider, cred.baseUrl);
      return;
    } catch (err) {
      if (params.signal?.aborted || emittedAnyText || !hasNext) {
        throw err instanceof Error ? err : new Error("AI stream failed.");
      }

      const reason =
        err instanceof Error ? err.message : "Provider error or rate limit";
      lastErr = err instanceof Error ? err : new Error(reason);

      markCredentialCooldown(params.userId, cred.provider, cred.baseUrl);
      const nextCred = list[i + 1];
      params.onFailover?.({
        fromProvider: cred.provider,
        toProvider: nextCred.provider,
        reason,
      });
    }
  }

  throw lastErr || new Error("All configured AI providers failed.");
}

export async function completeWithFailover(params: {
  candidates: ResolvedAICredential[];
  userId: string;
  messages: AIMessage[];
  temperature?: number;
  maxTokens?: number;
  lowLatency?: boolean;
  timeoutMs?: number;
}): Promise<{ text: string; credentialUsed: ResolvedAICredential }> {
  const list = params.candidates;
  let lastErr: Error | null = null;

  for (let i = 0; i < list.length; i++) {
    const cred = list[i];
    const hasNext = i < list.length - 1;
    const adapter = getAIAdapter(cred.provider);

    try {
      const res = await adapter.complete({
        apiKey: cred.apiKey,
        model: cred.model,
        baseUrl: cred.baseUrl,
        messages: params.messages,
        temperature: params.temperature,
        maxTokens: params.maxTokens,
        lowLatency: params.lowLatency,
        timeoutMs: hasNext ? Math.min(params.timeoutMs ?? 12_000, 9000) : params.timeoutMs,
        maxRetries: hasNext ? 0 : 1,
      });
      clearCredentialCooldown(params.userId, cred.provider, cred.baseUrl);
      return { text: res.text, credentialUsed: cred };
    } catch (err) {
      const reason =
        err instanceof Error ? err.message : "Provider failed";
      lastErr = err instanceof Error ? err : new Error(reason);
      if (!hasNext) throw lastErr;
      markCredentialCooldown(params.userId, cred.provider, cred.baseUrl);
    }
  }

  throw lastErr || new Error("All configured AI providers failed.");
}
