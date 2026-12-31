import { resilientFetch } from "./resilient-fetch";
import type {
  AIConnectionTestResult,
  AIProviderAdapter,
  AIRequestOptions,
  AIMessage,
  StreamChunk,
} from "./types";

const GEMINI_API_BASE = "https://generativelanguage.googleapis.com/v1beta";

export async function listGeminiModels(apiKey: string): Promise<string[]> {
  const res = await fetch(`${GEMINI_API_BASE}/models?pageSize=100`, {
    headers: { "x-goog-api-key": apiKey },
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    throw new Error(
      `Gemini models list failed (HTTP ${res.status}): ${errText.slice(0, 180)}`
    );
  }
  const data = (await res.json()) as {
    models?: Array<{
      name?: string;
      supportedGenerationMethods?: string[];
    }>;
  };
  return (data.models ?? [])
    .filter((m) =>
      m.supportedGenerationMethods?.includes("generateContent")
    )
    .map((m) => (m.name || "").replace(/^models\//, ""))
    .filter(Boolean);
}

function toGeminiPayload(
  messages: AIMessage[],
  temperature?: number,
  maxTokens?: number,
  options?: { model?: string; lowLatency?: boolean }
) {
  const systemParts = messages
    .filter((m) => m.role === "system")
    .map((m) => ({ text: m.content }));

  const contents = messages
    .filter((m) => m.role !== "system")
    .map((m) => ({
      role: m.role === "assistant" ? "model" : "user",
      parts: [{ text: m.content }],
    }));

  const supportsThinkingZero = Boolean(
    options?.lowLatency &&
      options?.model &&
      (options.model.includes("2.5-flash") || options.model.includes("flash-latest"))
  );

  return {
    ...(systemParts.length > 0 ? { systemInstruction: { parts: systemParts } } : {}),
    contents,
    generationConfig: {
      temperature: temperature ?? 0.4,
      maxOutputTokens: maxTokens ?? 1200,
      ...(supportsThinkingZero ? { thinkingConfig: { thinkingBudget: 0 } } : {}),
    },
  };
}

async function* parseGeminiSSE(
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
        try {
          const parsed = JSON.parse(payload) as {
            candidates?: Array<{
              content?: { parts?: Array<{ text?: string }> };
            }>;
          };
          const parts = parsed.candidates?.[0]?.content?.parts ?? [];
          for (const part of parts) {
            if (part.text) {
              fullText += part.text;
              yield { type: "delta", text: part.text };
            }
          }
        } catch {
          // Ignore partial SSE JSON
        }
      }
    }
    yield { type: "done", fullText };
  } finally {
    reader.releaseLock();
  }
}

export const geminiAdapter: AIProviderAdapter = {
  id: "gemini",

  async *streamChat(options: AIRequestOptions): AsyncIterable<StreamChunk> {
    const url = `${GEMINI_API_BASE}/models/${encodeURIComponent(
      options.model
    )}:streamGenerateContent?alt=sse`;

    const { response, retryCount } = await resilientFetch(
      url,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": options.apiKey,
        },
        body: JSON.stringify(
          toGeminiPayload(options.messages, options.temperature, options.maxTokens, {
            model: options.model,
            lowLatency: options.lowLatency,
          })
        ),
      },
      {
        provider: "gemini",
        timeoutMs: options.timeoutMs,
        maxRetries: options.maxRetries,
        signal: options.signal,
        onRetry: options.onRetry,
      }
    );

    if (!response.ok) {
      const errBody = await response.text().catch(() => "");
      throw new Error(
        `Gemini API returned HTTP ${response.status}: ${errBody.slice(0, 240) || response.statusText}`
      );
    }
    if (!response.body) {
      throw new Error("Gemini API returned an empty stream.");
    }

    for await (const chunk of parseGeminiSSE(response.body, options.signal)) {
      if (chunk.type === "done") {
        yield { ...chunk, retryCount };
      } else {
        yield chunk;
      }
    }
  },

  async complete(options: AIRequestOptions): Promise<{ text: string }> {
    const url = `${GEMINI_API_BASE}/models/${encodeURIComponent(
      options.model
    )}:generateContent`;

    const { response } = await resilientFetch(
      url,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": options.apiKey,
        },
        body: JSON.stringify(
          toGeminiPayload(options.messages, options.temperature, options.maxTokens, {
            model: options.model,
            lowLatency: options.lowLatency,
          })
        ),
      },
      {
        provider: "gemini",
        timeoutMs: options.timeoutMs,
        maxRetries: options.maxRetries,
        signal: options.signal,
        onRetry: options.onRetry,
      }
    );

    if (!response.ok) {
      const errBody = await response.text().catch(() => "");
      throw new Error(
        `Gemini API returned HTTP ${response.status}: ${errBody.slice(0, 240) || response.statusText}`
      );
    }

    const data = (await response.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    const text =
      data.candidates?.[0]?.content?.parts?.map((p) => p.text ?? "").join("") ?? "";
    return { text };
  },

  async generateEmbedding({ apiKey, text, signal }): Promise<number[]> {
    const url = `${GEMINI_API_BASE}/models/gemini-embedding-001:embedContent`;
    const response = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": apiKey,
      },
      body: JSON.stringify({
        model: "models/gemini-embedding-001",
        content: { parts: [{ text: text.slice(0, 8000) }] },
        outputDimensionality: 1536,
      }),
      signal,
    });

    if (!response.ok) {
      const errBody = await response.text().catch(() => "");
      throw new Error(
        `Gemini embedding failed (HTTP ${response.status}): ${errBody.slice(0, 180)}`
      );
    }

    const data = (await response.json()) as {
      embedding?: { values?: number[] };
    };
    const values = data.embedding?.values;
    if (!values || values.length === 0) {
      throw new Error("Gemini embedding response missing vector values.");
    }
    return values;
  },

  async testConnection({ apiKey, model }): Promise<AIConnectionTestResult> {
    const started = Date.now();
    try {
      const url = `${GEMINI_API_BASE}/models/${encodeURIComponent(model)}:generateContent`;
      const response = await fetch(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": apiKey,
        },
        body: JSON.stringify({
          contents: [{ role: "user", parts: [{ text: "Reply with OK." }] }],
          generationConfig: { maxOutputTokens: 5, temperature: 0 },
        }),
      });
      const latencyMs = Date.now() - started;

      if (!response.ok) {
        const errBody = await response.text().catch(() => "");
        let hint = "";
        if (response.status === 404) {
          try {
            const available = await listGeminiModels(apiKey);
            const flashOrPro = available
              .filter((m) => m.includes("gemini"))
              .slice(0, 6);
            if (flashOrPro.length > 0) {
              hint = ` Available models for your key: ${flashOrPro.join(", ")}`;
            }
          } catch {
            // Ignore secondary lookup failure
          }
        }
        return {
          ok: false,
          latencyMs,
          message: `HTTP ${response.status}: ${errBody.slice(0, 180) || response.statusText}${hint}`,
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
        message: err instanceof Error ? err.message : "Network error testing Gemini API.",
      };
    }
  },
};
