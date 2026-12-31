import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BrowserSpeechRecognitionClient } from "@/lib/speech/client-adapters";
import type { TranscriptEvent } from "@/types/domain";

interface MockRecInstance {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onstart: (() => void) | null;
  onresult: ((ev: unknown) => void) | null;
  onerror: ((ev: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: ReturnType<typeof vi.fn>;
  stop: ReturnType<typeof vi.fn>;
  abort: ReturnType<typeof vi.fn>;
}

describe("BrowserSpeechRecognitionClient self-healing", () => {
  const originalWindow = globalThis.window;
  let instances: MockRecInstance[] = [];

  beforeEach(() => {
    vi.useFakeTimers();
    instances = [];

    class FakeSpeechRecognition implements MockRecInstance {
      continuous = false;
      interimResults = false;
      lang = "en-US";
      onstart: (() => void) | null = null;
      onresult: ((ev: unknown) => void) | null = null;
      onerror: ((ev: { error: string }) => void) | null = null;
      onend: (() => void) | null = null;
      start = vi.fn();
      stop = vi.fn();
      abort = vi.fn();
      constructor() {
        instances.push(this);
      }
    }

    (globalThis as unknown as { window: Record<string, unknown> }).window = {
      SpeechRecognition: FakeSpeechRecognition,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    };
  });

  afterEach(() => {
    vi.useRealTimers();
    (globalThis as unknown as { window: unknown }).window = originalWindow;
  });

  it("recovers seamlessly from transient network and abort errors without surfacing an error banner", async () => {
    const events: TranscriptEvent[] = [];
    const statuses: string[] = [];

    const client = new BrowserSpeechRecognitionClient("en-IN", {
      onEvent: (e) => events.push(e),
      onStatusChange: (s) => statuses.push(s),
    });

    await client.start();
    expect(instances).toHaveLength(1);
    expect(statuses).toContain("connected");

    // Simulate transient Chrome "network" drop followed by clean restart
    instances[0].onerror?.({ error: "network" });
    expect(events.filter((e) => e.type === "error")).toHaveLength(0);
    expect(statuses.at(-1)).toBe("reconnecting");

    await vi.advanceTimersByTimeAsync(200);
    expect(instances).toHaveLength(2);
    instances[1].onstart?.();
    expect(statuses.at(-1)).toBe("connected");

    // Simulate transient "aborted" blip 4 times across a session -> never kills mic
    for (let i = 1; i < 4; i++) {
      instances[i].onerror?.({ error: "aborted" });
      await vi.advanceTimersByTimeAsync(100);
      instances[i + 1]?.onstart?.();
    }
    expect(events.filter((e) => e.type === "error")).toHaveLength(0);

    await client.stop();
  });

  it("falls back automatically from en-IN to en-US on language-not-supported", async () => {
    const events: TranscriptEvent[] = [];
    const client = new BrowserSpeechRecognitionClient("en-IN", {
      onEvent: (e) => events.push(e),
      onStatusChange: () => {},
    });

    await client.start();
    instances[0].onerror?.({ error: "language-not-supported" });
    await vi.advanceTimersByTimeAsync(100);

    expect(instances).toHaveLength(2);
    expect(instances[1].lang).toBe("en-US");
    expect(events.filter((e) => e.type === "error")).toHaveLength(0);

    await client.stop();
  });

  it("stops cleanly and reports permission errors when mic access is denied", async () => {
    const events: TranscriptEvent[] = [];
    const statuses: string[] = [];
    const client = new BrowserSpeechRecognitionClient("en-US", {
      onEvent: (e) => events.push(e),
      onStatusChange: (s) => statuses.push(s),
    });

    await client.start();
    instances[0].onerror?.({ error: "not-allowed" });

    expect(statuses.at(-1)).toBe("disconnected");
    expect(events).toHaveLength(1);
    expect(events[0].type).toBe("error");
    expect(events[0].error).toContain("denied");
  });
});
