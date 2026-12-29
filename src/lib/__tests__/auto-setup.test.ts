import { describe, expect, it } from "vitest";
import {
  classifyConnectionMessage,
  detectProviderFromKey,
  selectOptimalModel,
  validateCustomBaseUrl,
} from "@/lib/ai/auto-setup";

describe("Automatic AI Provider Setup", () => {
  it("detects providers accurately from API key prefixes", () => {
    expect(detectProviderFromKey("AIzaSyTestKey123")?.provider).toBe("gemini");
    expect(detectProviderFromKey("sk-ant-api03-test")?.provider).toBe("anthropic");
    expect(detectProviderFromKey("nvapi-test-123")?.provider).toBe("nvidia");
    expect(detectProviderFromKey("sk-proj-abc123")?.provider).toBe("openai");
    expect(detectProviderFromKey("gsk_test123")).toEqual({
      provider: "openai_compatible",
      inferredBaseUrl: "https://api.groq.com/openai/v1",
    });
    expect(detectProviderFromKey("unknown-key")).toBeNull();
  });

  it("validates custom base URLs securely", () => {
    expect(validateCustomBaseUrl("https://api.groq.com/openai/v1/")).toBe(
      "https://api.groq.com/openai/v1"
    );
    expect(validateCustomBaseUrl("http://localhost:11434/v1")).toBe(
      "http://localhost:11434/v1"
    );
    expect(() => validateCustomBaseUrl("http://example.com/v1")).toThrow(/HTTPS/);
    expect(() => validateCustomBaseUrl("https://169.254.169.254/latest")).toThrow(
      /Private or link-local/
    );
    expect(() => validateCustomBaseUrl("https://10.0.0.1/v1")).toThrow(
      /Private or link-local/
    );
    expect(() => validateCustomBaseUrl("not-a-url")).toThrow(/valid URL/);
  });

  it("selects optimal streaming chat models and filters non-chat models", () => {
    expect(
      selectOptimalModel("gemini", [
        "text-embedding-004",
        "gemini-2.5-pro",
        "gemini-flash-latest",
      ])
    ).toBe("gemini-flash-latest");

    expect(
      selectOptimalModel("openai", [
        "whisper-1",
        "text-embedding-3-small",
        "gpt-4o",
        "gpt-4o-mini",
      ])
    ).toBe("gpt-4o-mini");

    expect(
      selectOptimalModel("nvidia", [
        "nvidia/nv-embedqa-e5-v5",
        "meta/llama-3.1-8b-instruct",
        "meta/llama-3.3-70b-instruct",
      ])
    ).toBe("meta/llama-3.3-70b-instruct");
  });

  it("classifies provider errors into clear user-facing statuses", () => {
    expect(classifyConnectionMessage("HTTP 401: invalid_api_key", false).message).toBe(
      "Invalid API key."
    );
    expect(
      classifyConnectionMessage("HTTP 429: You exceeded your current quota", false)
        .message
    ).toBe("Insufficient quota.");
    expect(classifyConnectionMessage("HTTP 429: Too many requests", false).message).toBe(
      "Rate limit reached."
    );
    expect(classifyConnectionMessage("HTTP 503: Service unavailable", false).message).toBe(
      "Provider unavailable."
    );
    expect(classifyConnectionMessage("fetch failed ENOTFOUND", true).message).toBe(
      "Custom endpoint error."
    );
  });
});
