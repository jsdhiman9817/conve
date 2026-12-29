export interface SSECallbacks<TEvent extends string = string> {
  onEvent: (event: TEvent, data: unknown) => void;
  onError?: (error: Error) => void;
}

export async function consumeSSEStream(
  url: string,
  body: unknown,
  callbacks: SSECallbacks,
  signal?: AbortSignal
): Promise<void> {
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal,
  });

  if (!response.ok) {
    const errPayload = await response.json().catch(() => null);
    throw new Error(
      (errPayload as { error?: string } | null)?.error ||
        `Request failed with HTTP ${response.status}`
    );
  }

  if (!response.body) {
    throw new Error("Server returned an empty stream.");
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  try {
    while (true) {
      if (signal?.aborted) break;
      const { value, done } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });
      const blocks = buffer.split("\n\n");
      buffer = blocks.pop() ?? "";

      for (const block of blocks) {
        if (!block.trim()) continue;
        let eventName = "message";
        const dataLines: string[] = [];

        for (const line of block.split("\n")) {
          if (line.startsWith("event:")) {
            eventName = line.slice(6).trim();
          } else if (line.startsWith("data:")) {
            dataLines.push(line.slice(5).trim());
          }
        }

        if (dataLines.length === 0) continue;
        const rawData = dataLines.join("\n");
        try {
          const parsed = JSON.parse(rawData);
          callbacks.onEvent(eventName, parsed);
        } catch {
          callbacks.onEvent(eventName, rawData);
        }
      }
    }
  } catch (err) {
    if (signal?.aborted) return;
    if (callbacks.onError) {
      callbacks.onError(err instanceof Error ? err : new Error("Stream interrupted."));
    } else {
      throw err;
    }
  } finally {
    reader.releaseLock();
  }
}
