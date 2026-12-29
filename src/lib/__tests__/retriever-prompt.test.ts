import { describe, expect, it } from "vitest";
import {
  formatClassifiedKnowledge,
  TRUTHFULNESS_CORE_DIRECTIVE,
} from "@/lib/knowledge/retriever";

describe("Knowledge Classification & Truthfulness Prompting", () => {
  it("separates confirmed facts from hypothetical examples and unverified notes", () => {
    const formatted = formatClassifiedKnowledge([
      {
        title: "Verified Audience",
        classification: "confirmed_fact",
        content: "Last summit had 220 registered attendees.",
      },
      {
        title: "Sample Tier Pricing",
        classification: "hypothetical_example",
        content: "Example tier of $5,000 for illustration.",
      },
      {
        title: "Draft Venue Cost",
        classification: "awaiting_verification",
        content: "Estimated venue cost around $1,200.",
      },
    ]);

    expect(formatted).toContain("CONFIRMED FACTS (Verified");
    expect(formatted).toContain("HYPOTHETICAL EXAMPLES (Illustrative ONLY");
    expect(formatted).toContain("AWAITING VERIFICATION (Do NOT present as confirmed");
    expect(TRUTHFULNESS_CORE_DIRECTIVE).toContain("NEVER invent or fabricate");
  });
});
