import { describe, expect, it } from "vitest";
import {
  CURATED_FILLER_LIBRARY,
  detectQuestionCategory,
  selectProfessionalStarter,
} from "@/lib/live/filler-phrases";

describe("Instant Professional Fillers & Conversation Starters", () => {
  it("keeps every curated phrase concise (4 to 12 words)", () => {
    for (const phrases of Object.values(CURATED_FILLER_LIBRARY)) {
      for (const item of phrases) {
        const wordCount = item.text.trim().split(/\s+/).length;
        expect(wordCount).toBeGreaterThanOrEqual(4);
        expect(wordCount).toBeLessThanOrEqual(12);
      }
    }
  });

  it("detects question categories accurately and rejects unclear short noise", () => {
    expect(detectQuestionCategory("uh um yeah")).toBeNull();
    expect(detectQuestionCategory("Tell me about yourself and your role")).toBe(
      "introduction"
    );
    expect(
      detectQuestionCategory("can you please tell me a bit about yourself")
    ).toBe("introduction");
    expect(detectQuestionCategory("What benefits do sponsors get?")).toBe(
      "sponsorship"
    );
    expect(detectQuestionCategory("What is your previous experience with events?")).toBe(
      "experience"
    );
    expect(detectQuestionCategory("What do you think about our community focus?")).toBe(
      "opinion"
    );
    expect(detectQuestionCategory("Why should we invest our budget here?")).toBe(
      "difficult"
    );
  });

  it("avoids repeating the same phrase in consecutive responses", () => {
    const first = selectProfessionalStarter({
      text: "What kind of collaboration are you looking for?",
      recentPhrases: [],
      formality: "professional",
    });
    expect(first).not.toBeNull();

    const second = selectProfessionalStarter({
      text: "How do you structure sponsorship deliverables?",
      recentPhrases: [first!.phrase],
      formality: "professional",
    });
    expect(second).not.toBeNull();
    expect(second!.phrase).not.toBe(first!.phrase);
  });

  it("adapts phrase tone to simple English profiles", () => {
    const starter = selectProfessionalStarter({
      text: "Tell me about yourself please",
      recentPhrases: [],
      complexity: "simple",
      formality: "balanced",
    });
    expect(starter?.category).toBe("introduction");
    expect(starter?.phrase).toBe("Sure, let me give you a quick introduction.");
  });
});
