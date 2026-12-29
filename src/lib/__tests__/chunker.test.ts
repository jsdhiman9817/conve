import { describe, expect, it } from "vitest";
import { chunkText, estimateTokens } from "@/lib/knowledge/chunker";

describe("Knowledge Chunker", () => {
  it("keeps short documents as a single chunk", () => {
    const chunks = chunkText("Ergons hosts community tech meetups in Delhi.");
    expect(chunks).toHaveLength(1);
    expect(chunks[0].index).toBe(0);
    expect(chunks[0].tokenEstimate).toBeGreaterThan(0);
  });

  it("splits long text with overlap and sequential indices", () => {
    const para =
      "Our sponsorship tiers include Title Sponsor, Gold Partner, and Community Supporter. ".repeat(
        18
      );
    const chunks = chunkText(para, 400, 80);
    expect(chunks.length).toBeGreaterThan(2);
    chunks.forEach((chunk, idx) => {
      expect(chunk.index).toBe(idx);
      expect(chunk.content.length).toBeLessThanOrEqual(520);
      expect(chunk.tokenEstimate).toBe(estimateTokens(chunk.content));
    });
  });

  it("returns empty array for blank text", () => {
    expect(chunkText("   \n\n  ")).toEqual([]);
  });
});
