import { resilientFetch } from "./resilient-fetch";
import type {
  AIConnectionTestResult,
  AIProviderAdapter,
  AIRequestOptions,
  StreamChunk,
} from "./types";

function normalizeBaseUrl(
  baseUrl?: string | null,
  fallbackBaseUrl = "https://api.openai.com/v1"
): string {
  const cleaned = baseUrl?.trim().replace(/\/+$/, "");
  return cleaned && cleaned.length > 0 ? cleaned : fallbackBaseUrl;
}

async function* parseOpenAISSE(
  body: ReadableStream<Uint8Array>,
  signal?: AbortSignal
): AsyncIterable<StreamChunk> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let fullText = "";

  try {
    while (true) {
      if (signal?.aborted) break;
      const { value, done } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";

      for (const rawLine of lines) {
        const line = rawLine.trim();
        if (!line || !line.startsWith("data:")) continue;
        const payload = line.slice(5).trim();
        if (payload === "[DONE]") {
          yield { type: "done", fullText };
          return;
        }
        try {
          const parsed = JSON.parse(payload) as {
            choices?: Array<{ delta?: { content?: string } }>;
            usage?: { prompt_tokens?: number; completion_tokens?: number };
          };
          const delta = parsed.choices?.[0]?.delta?.content;
          if (delta) {
            fullText += delta;
            yield { type: "delta", text: delta };
          }
        } catch {
          // Ignore malformed keep-alive chunk
        }
      }
    }
    yield { type: "done", fullText };
  } finally {
    reader.releaseLock();
  }
}

export function createOpenAIAdapter(
  providerId: "openai" | "nvidia" | "openai_compatible" = "openai",
  defaultBaseUrl = "https://api.openai.com/v1"
): AIProviderAdapter {
  return {
    id: providerId,

    async *streamChat(options: AIRequestOptions): AsyncIterable<StreamChunk> {
      const baseUrl = normalizeBaseUrl(options.baseUrl, defaultBaseUrl);
      const { response, retryCount } = await resilientFetch(
        `${baseUrl}/chat/completions`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${options.apiKey}`,
          },
          body: JSON.stringify({
            model: options.model,
            messages: options.messages,
            temperature: options.temperature ?? 0.4,
            max_tokens: options.maxTokens ?? 1024,
            stream: true,
          }),
        },
        {
          provider: providerId,
          baseUrl,
          timeoutMs: options.timeoutMs,
          maxRetries: options.maxRetries,
          signal: options.signal,
          onRetry: options.onRetry,
        }
      );

      if (!response.ok) {
        const errBody = await response.text().catch(() => "");
        throw new Error(
          `AI provider returned HTTP ${response.status}: ${errBody.slice(0, 240) || response.statusText}`
        );
      }
      if (!response.body) {
        throw new Error("AI provider returned an empty response stream.");
      }

      for await (const chunk of parseOpenAISSE(response.body, options.signal)) {
        if (chunk.type === "done") {
          yield { ...chunk, retryCount };
        } else {
          yield chunk;
        }
      }
    },

    async complete(options: AIRequestOptions): Promise<{ text: string }> {
      const baseUrl = normalizeBaseUrl(options.baseUrl, defaultBaseUrl);
      const { response } = await resilientFetch(
        `${baseUrl}/chat/completions`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${options.apiKey}`,
          },
          body: JSON.stringify({
            model: options.model,
            messages: options.messages,
            temperature: options.temperature ?? 0.3,
            max_tokens: options.maxTokens ?? 1600,
            stream: false,
          }),
        },
        {
          provider: providerId,
          baseUrl,
          timeoutMs: options.timeoutMs,
          maxRetries: options.maxRetries,
          signal: options.signal,
          onRetry: options.onRetry,
        }
      );

      if (!response.ok) {
        const errBody = await response.text().catch(() => "");
        throw new Error(
          `AI provider returned HTTP ${response.status}: ${errBody.slice(0, 240) || response.statusText}`
        );
      }

      const data = (await response.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
      };
      return { text: data.choices?.[0]?.message?.content ?? "" };
    },

    async generateEmbedding({ apiKey, text, baseUrl, signal }): Promise<number[]> {
      const endpoint = `${normalizeBaseUrl(baseUrl, defaultBaseUrl)}/embeddings`;
      const response = await fetch(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model: "text-embedding-3-small",
          input: text.slice(0, 8000),
          dimensions: 1536,
        }),
        signal,
      });

      if (!response.ok) {
        const errBody = await response.text().catch(() => "");
        throw new Error(
          `Embedding generation failed (HTTP ${response.status}): ${errBody.slice(0, 180)}`
        );
      }

      const data = (await response.json()) as {
        data?: Array<{ embedding?: number[] }>;
      };
      const vector = data.data?.[0]?.embedding;
      if (!vector || vector.length === 0) {
        throw new Error("Embedding response did not include vector data.");
      }
      return vector;
    },

    async testConnection({ apiKey, model, baseUrl }): Promise<AIConnectionTestResult> {
      const started = Date.now();
      const endpoint = `${normalizeBaseUrl(baseUrl, defaultBaseUrl)}/chat/completions`;
      try {
        const response = await fetch(endpoint, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${apiKey}`,
          },
          body: JSON.stringify({
            model,
            messages: [{ role: "user", content: "Reply with OK." }],
            max_tokens: 5,
            temperature: 0,
          }),
        });
        const latencyMs = Date.now() - started;

        if (!response.ok) {
          const errText = await response.text().catch(() => "");
          return {
            ok: false,
            latencyMs,
            message: `HTTP ${response.status}: ${errText.slice(0, 180) || response.statusText}`,
          };
        }

        const data = (await response.json()) as { model?: string };
        return {
          ok: true,
          latencyMs,
          resolvedModel: data.model ?? model,
          message: `Connected to ${data.model ?? model} (${latencyMs} ms)`,
        };
      } catch (err) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          message: err instanceof Error ? err.message : "Network error while testing connection.",
        };
      }
    },
  };
}
