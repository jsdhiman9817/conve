import { afterEach, describe, expect, it, vi } from "vitest";
import {
  computeJitteredBackoffMs,
  parseRetryAfterMs,
  resilientFetch,
} from "@/lib/ai/resilient-fetch";

describe("OpenRouter & Provider Resilient Fetch", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("parses Retry-After header seconds and bounds jittered backoff", () => {
    expect(parseRetryAfterMs("2")).toBe(2000);
    expect(parseRetryAfterMs(null)).toBeNull();
    const delay = computeJitteredBackoffMs(1, 300, 5000);
    expect(delay).toBeGreaterThanOrEqual(300);
    expect(delay).toBeLessThanOrEqual(600);
  });

  it("retries HTTP 429 on OpenRouter respecting Retry-After and succeeds without model switching", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: { message: "Rate limit" } }), {
          status: 429,
          headers: { "retry-after": "0" },
        })
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ ok: true }), { status: 200 })
      );

    vi.stubGlobal("fetch", fetchMock);

    const retries: number[] = [];
    const { response, retryCount } = await resilientFetch(
      "https://openrouter.ai/api/v1/chat/completions",
      { method: "POST", body: JSON.stringify({ model: "openai/gpt-4o-mini" }) },
      {
        provider: "openai_compatible",
        baseUrl: "https://openrouter.ai/api/v1",
        maxRetries: 2,
        onRetry: (info) => retries.push(info.status),
      }
    );

    expect(response.status).toBe(200);
    expect(retryCount).toBe(1);
    expect(retries).toEqual([429]);
    // Verify model payload was never altered across retries
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[1][1]?.body).toBe(
      JSON.stringify({ model: "openai/gpt-4o-mini" })
    );
  });

  it("does not retry HTTP 429 insufficient_quota or HTTP 401 invalid key", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: { code: "insufficient_quota" } }), {
          status: 429,
        })
      )
      .mockResolvedValueOnce(new Response("Unauthorized", { status: 401 }));

    vi.stubGlobal("fetch", fetchMock);

    const quotaRes = await resilientFetch(
      "https://openrouter.ai/api/v1/chat/completions",
      { method: "POST" },
      { provider: "openai_compatible", baseUrl: "https://openrouter.ai/api/v1" }
    );
    expect(quotaRes.retryCount).toBe(0);
    expect(quotaRes.response.status).toBe(429);

    const authRes = await resilientFetch(
      "https://openrouter.ai/api/v1/chat/completions",
      { method: "POST" },
      { provider: "openai_compatible", baseUrl: "https://openrouter.ai/api/v1" }
    );
    expect(authRes.retryCount).toBe(0);
    expect(authRes.response.status).toBe(401);
  });

  it("caps OpenRouter concurrency to prevent burst 429s", async () => {
    let active = 0;
    let maxObserved = 0;

    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        active++;
        maxObserved = Math.max(maxObserved, active);
        await new Promise((r) => setTimeout(r, 30));
        active--;
        return new Response("{}", { status: 200 });
      })
    );

    await Promise.all(
      Array.from({ length: 6 }, () =>
        resilientFetch(
          "https://openrouter.ai/api/v1/chat/completions",
          { method: "POST" },
          {
            provider: "openai_compatible",
            baseUrl: "https://openrouter.ai/api/v1",
            maxConcurrency: 2,
          }
        )
      )
    );

    expect(maxObserved).toBeLessThanOrEqual(2);
  });
});
