import { resilientFetch } from "./resilient-fetch";
import type {
  AIConnectionTestResult,
  AIProviderAdapter,
  AIRequestOptions,
  AIMessage,
  StreamChunk,
} from "./types";

const ANTHROPIC_URL = "https://api.anthropic.com/v1/messages";

function toAnthropicBody(
  messages: AIMessage[],
  model: string,
  stream: boolean,
  temperature?: number,
  maxTokens?: number
) {
  const system = messages
    .filter((m) => m.role === "system")
    .map((m) => m.content)
    .join("\n\n");

  const filtered = messages
    .filter((m) => m.role !== "system")
    .map((m) => ({
      role: m.role === "assistant" ? ("assistant" as const) : ("user" as const),
      content: m.content,
    }));

  return {
    model,
    max_tokens: maxTokens ?? 1200,
    temperature: temperature ?? 0.4,
    stream,
    ...(system ? { system } : {}),
    messages: filtered,
  };
}

async function* parseAnthropicSSE(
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
        if (!line.startsWith("data:")) continue;
        const payload = line.slice(5).trim();
        try {
          const parsed = JSON.parse(payload) as {
            type?: string;
            delta?: { type?: string; text?: string };
          };
          if (parsed.type === "content_block_delta" && parsed.delta?.text) {
            fullText += parsed.delta.text;
            yield { type: "delta", text: parsed.delta.text };
          } else if (parsed.type === "message_stop") {
            yield { type: "done", fullText };
            return;
          }
        } catch {
          // Ignore non-JSON lines
        }
      }
    }
    yield { type: "done", fullText };
  } finally {
    reader.releaseLock();
  }
}

export const anthropicAdapter: AIProviderAdapter = {
  id: "anthropic",

  async *streamChat(options: AIRequestOptions): AsyncIterable<StreamChunk> {
    const { response, retryCount } = await resilientFetch(
      ANTHROPIC_URL,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-api-key": options.apiKey,
          "anthropic-version": "2023-06-01",
        },
        body: JSON.stringify(
          toAnthropicBody(
            options.messages,
            options.model,
            true,
            options.temperature,
            options.maxTokens
          )
        ),
      },
      {
        provider: "anthropic",
        timeoutMs: options.timeoutMs,
        maxRetries: options.maxRetries,
        signal: options.signal,
        onRetry: options.onRetry,
      }
    );

    if (!response.ok) {
      const errBody = await response.text().catch(() => "");
      throw new Error(
        `Anthropic API returned HTTP ${response.status}: ${errBody.slice(0, 240) || response.statusText}`
      );
    }
    if (!response.body) {
      throw new Error("Anthropic API returned an empty stream.");
    }

    for await (const chunk of parseAnthropicSSE(response.body, options.signal)) {
      if (chunk.type === "done") {
        yield { ...chunk, retryCount };
      } else {
        yield chunk;
      }
    }
  },

  async complete(options: AIRequestOptions): Promise<{ text: string }> {
    const { response } = await resilientFetch(
      ANTHROPIC_URL,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-api-key": options.apiKey,
          "anthropic-version": "2023-06-01",
        },
        body: JSON.stringify(
          toAnthropicBody(
            options.messages,
            options.model,
            false,
            options.temperature,
            options.maxTokens
          )
        ),
      },
      {
        provider: "anthropic",
        timeoutMs: options.timeoutMs,
        maxRetries: options.maxRetries,
        signal: options.signal,
        onRetry: options.onRetry,
      }
    );

    if (!response.ok) {
      const errBody = await response.text().catch(() => "");
      throw new Error(
        `Anthropic API returned HTTP ${response.status}: ${errBody.slice(0, 240) || response.statusText}`
      );
    }

    const data = (await response.json()) as {
      content?: Array<{ type?: string; text?: string }>;
    };
    const text =
      data.content?.map((block) => block.text ?? "").join("") ?? "";
    return { text };
  },

  async testConnection({ apiKey, model }): Promise<AIConnectionTestResult> {
    const started = Date.now();
    try {
      const response = await fetch(ANTHROPIC_URL, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-api-key": apiKey,
          "anthropic-version": "2023-06-01",
        },
        body: JSON.stringify({
          model,
          max_tokens: 5,
          messages: [{ role: "user", content: "Reply with OK." }],
        }),
      });
      const latencyMs = Date.now() - started;

      if (!response.ok) {
        const errBody = await response.text().catch(() => "");
        return {
          ok: false,
          latencyMs,
          message: `HTTP ${response.status}: ${errBody.slice(0, 180) || response.statusText}`,
        };
      }

      return {
        ok: true,
        latencyMs,
        resolvedModel: model,
        message: `Connected to ${model} (${latencyMs} ms)`,
      };
    } catch (err) {
      return {
        ok: false,
        latencyMs: Date.now() - started,
        message: err instanceof Error ? err.message : "Network error testing Anthropic API.",
      };
    }
  },
};
