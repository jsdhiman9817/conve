import { describe, expect, it, beforeEach } from "vitest";
import { decryptSecret, encryptSecret, maskApiKey } from "@/lib/crypto/encryption";

describe("AES-256-GCM Credential Encryption", () => {
  beforeEach(() => {
    process.env.APP_ENCRYPTION_KEY =
      "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
  });

  it("encrypts and decrypts secrets losslessly", () => {
    const rawKey = "sk-proj-test-secret-9876543210";
    const encrypted = encryptSecret(rawKey);
    expect(encrypted).not.toContain(rawKey);
    expect(encrypted.split(":")).toHaveLength(3);
    expect(decryptSecret(encrypted)).toBe(rawKey);
  });

  it("detects tampered ciphertext via GCM auth tag", () => {
    const encrypted = encryptSecret("dg-secret-key-xyz");
    const parts = encrypted.split(":");
    parts[2] = Buffer.from("tampered-data").toString("base64");
    expect(() => decryptSecret(parts.join(":"))).toThrow();
  });

  it("masks API keys safely without exposing middle characters", () => {
    expect(maskApiKey("sk-1234567890abcdef")).toBe("sk-1••••••cdef");
    expect(maskApiKey("short")).toBe("••••••••");
  });
});
