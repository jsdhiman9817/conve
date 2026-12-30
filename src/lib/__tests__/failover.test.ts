import { describe, expect, it, vi } from "vitest";
import {
  clearCredentialCooldown,
  getHealthyOrderedCredentials,
  markCredentialCooldown,
} from "@/lib/live/context-cache";
import type { ResolvedAICredential } from "@/lib/services/api-config";

const mocks = vi.hoisted(() => ({
  getAIAdapter: vi.fn(),
}));

vi.mock("@/lib/ai/registry", () => ({
  getAIAdapter: mocks.getAIAdapter,
}));

import { completeWithFailover, streamWithFailover } from "@/lib/ai/failover";

describe("Multi-API Zero-Delay Failover", () => {
  const openrouterCred: ResolvedAICredential = {
    provider: "openai_compatible",
    apiKey: "or-key",
    model: "meta-llama/llama-3.3-70b-instruct:free",
    baseUrl: "https://openrouter.ai/api/v1",
    source: "user_db",
  };

  const nvidiaCred: ResolvedAICredential = {
    provider: "nvidia",
    apiKey: "nv-key",
    model: "meta/llama-3.3-70b-instruct",
    baseUrl: null,
    source: "user_db",
  };

  it("shifts seamlessly to backup provider and puts failing primary on cooldown", async () => {
    clearCredentialCooldown("user-1", openrouterCred.provider, openrouterCred.baseUrl);
    clearCredentialCooldown("user-1", nvidiaCred.provider, nvidiaCred.baseUrl);

    mocks.getAIAdapter.mockImplementation((provider: string) => {
      if (provider === "openai_compatible") {
        return {
          async *streamChat() {
            throw new Error("HTTP 429 rate limit reached");
          },
          complete: async () => {
            throw new Error("HTTP 429 rate limit reached");
          },
        };
      }
      return {
        async *streamChat() {
          yield { type: "delta", text: "Hello from NVIDIA!" };
          yield { type: "done", retryCount: 0 };
        },
        complete: async () => ({ text: "Fallback ok" }),
      };
    });

    const failovers: Array<{ fromProvider: string; toProvider: string }> = [];
    let collected = "";

    for await (const chunk of streamWithFailover({
      candidates: [openrouterCred, nvidiaCred],
      userId: "user-1",
      messages: [{ role: "user", content: "Hi" }],
      onFailover: (info) => failovers.push(info),
    })) {
      if (chunk.type === "delta" && chunk.text) {
        collected += chunk.text;
      }
    }

    expect(collected).toBe("Hello from NVIDIA!");
    expect(failovers).toHaveLength(1);
    expect(failovers[0].fromProvider).toBe("openai_compatible");
    expect(failovers[0].toProvider).toBe("nvidia");

    // Next turn immediately orders healthy NVIDIA first (0ms delay skipping cooled primary)
    const reordered = getHealthyOrderedCredentials("user-1", [
      openrouterCred,
      nvidiaCred,
    ]);
    expect(reordered[0].provider).toBe("nvidia");

    const completionRes = await completeWithFailover({
      candidates: reordered,
      userId: "user-1",
      messages: [{ role: "user", content: "Hi" }],
    });
    expect(completionRes.text).toBe("Fallback ok");
    expect(completionRes.credentialUsed.provider).toBe("nvidia");

    markCredentialCooldown("user-1", "nvidia", null, 0);
    clearCredentialCooldown("user-1", openrouterCred.provider, openrouterCred.baseUrl);
  });
});
