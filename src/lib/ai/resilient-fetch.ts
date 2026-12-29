export interface ResilientFetchOptions {
  provider: string;
  baseUrl?: string | null;
  timeoutMs?: number;
  maxRetries?: number;
  maxConcurrency?: number;
  signal?: AbortSignal;
  onRetry?: (info: { attempt: number; delayMs: number; status: number }) => void;
}

class Semaphore {
  private active = 0;
  private queue: Array<() => void> = [];

  constructor(private readonly max: number) {}

  async acquire(signal?: AbortSignal): Promise<() => void> {
    if (signal?.aborted) {
      throw new DOMException("Aborted", "AbortError");
    }

    if (this.active < this.max) {
      this.active++;
      return () => this.release();
    }

    return new Promise<() => void>((resolve, reject) => {
      const onAbort = () => {
        const idx = this.queue.indexOf(grant);
        if (idx >= 0) this.queue.splice(idx, 1);
        reject(new DOMException("Aborted", "AbortError"));
      };

      const grant = () => {
        signal?.removeEventListener("abort", onAbort);
        this.active++;
        resolve(() => this.release());
      };

      signal?.addEventListener("abort", onAbort, { once: true });
      this.queue.push(grant);
    });
  }

  private release() {
    this.active = Math.max(0, this.active - 1);
    const next = this.queue.shift();
    if (next) next();
  }
}

const providerSemaphores = new Map<string, Semaphore>();

function getProviderSemaphore(key: string, maxConcurrency: number): Semaphore {
  let sem = providerSemaphores.get(key);
  if (!sem) {
    sem = new Semaphore(maxConcurrency);
    providerSemaphores.set(key, sem);
  }
  return sem;
}

export function parseRetryAfterMs(headerVal: string | null): number | null {
  if (!headerVal) return null;
  const trimmed = headerVal.trim();
  const seconds = Number(trimmed);
  if (!Number.isNaN(seconds) && seconds >= 0) {
    return Math.min(15_000, Math.round(seconds * 1000));
  }
  const dateMs = Date.parse(trimmed);
  if (!Number.isNaN(dateMs)) {
    return Math.max(0, Math.min(15_000, dateMs - Date.now()));
  }
  return null;
}

export function computeJitteredBackoffMs(
  attempt: number,
  baseDelayMs = 350,
  capMs = 6000
): number {
  const exp = Math.min(capMs, baseDelayMs * Math.pow(2, attempt));
  // Full jitter in [0.5 * exp, exp] to prevent thundering herd retries
  return Math.round(exp * (0.5 + Math.random() * 0.5));
}

function sleepWithAbort(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException("Aborted", "AbortError"));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new DOMException("Aborted", "AbortError"));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

function isRetryableStatus(status: number): boolean {
  return status === 429 || status === 502 || status === 503 || status === 504;
}

/**
 * Provider-aware resilient fetch:
 * - Enforces per-provider concurrency caps (preventing OpenRouter 429 bursts)
 * - Composes caller AbortSignal with an explicit timeout
 * - Respects Retry-After headers and uses exponential backoff with jitter
 * - Never retries non-transient 400/401/403/404 or quota-exhaustion errors
 */
export async function resilientFetch(
  url: string,
  init: RequestInit,
  options: ResilientFetchOptions
): Promise<{ response: Response; retryCount: number }> {
  const isOpenRouter =
    Boolean(options.baseUrl?.includes("openrouter.ai")) ||
    url.includes("openrouter.ai");
  const maxConcurrency = options.maxConcurrency ?? (isOpenRouter ? 2 : 4);
  const maxRetries = options.maxRetries ?? (isOpenRouter ? 2 : 1);
  const timeoutMs = options.timeoutMs ?? 15_000;

  const semKey = `${options.provider}:${isOpenRouter ? "openrouter" : "default"}`;
  const semaphore = getProviderSemaphore(semKey, maxConcurrency);
  const release = await semaphore.acquire(options.signal);

  let retryCount = 0;

  try {
    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      const timeoutSignal = AbortSignal.timeout(timeoutMs);
      const composedSignal = options.signal
        ? AbortSignal.any([options.signal, timeoutSignal])
        : timeoutSignal;

      try {
        const response = await fetch(url, {
          ...init,
          signal: composedSignal,
        });

        if (response.ok || !isRetryableStatus(response.status)) {
          return { response, retryCount };
        }

        // Do not retry if provider explicitly says quota is exhausted (not a rate limit)
        if (response.status === 429) {
          const clonedText = await response
            .clone()
            .text()
            .catch(() => "");
          if (
            clonedText.toLowerCase().includes("insufficient_quota") ||
            clonedText.toLowerCase().includes("credit balance")
          ) {
            return { response, retryCount };
          }
        }

        if (attempt >= maxRetries) {
          return { response, retryCount };
        }

        const retryAfterMs = parseRetryAfterMs(response.headers.get("retry-after"));
        const delayMs = retryAfterMs ?? computeJitteredBackoffMs(attempt);

        retryCount++;
        options.onRetry?.({
          attempt: retryCount,
          delayMs,
          status: response.status,
        });

        await sleepWithAbort(delayMs, options.signal);
      } catch (err) {
        if (options.signal?.aborted) {
          throw err;
        }
        if (attempt >= maxRetries) {
          throw err;
        }
        const delayMs = computeJitteredBackoffMs(attempt);
        retryCount++;
        options.onRetry?.({ attempt: retryCount, delayMs, status: 0 });
        await sleepWithAbort(delayMs, options.signal);
      }
    }

    throw new Error("Exhausted provider request attempts.");
  } finally {
    release();
  }
}
