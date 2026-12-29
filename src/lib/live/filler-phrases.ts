import type { EnglishComplexity, FormalityLevel } from "@/types/domain";

export type QuestionCategory =
  | "introduction"
  | "sponsorship"
  | "experience"
  | "opinion"
  | "difficult"
  | "neutral";

export interface FillerPhraseOption {
  text: string;
  tone: "any" | "balanced" | "professional" | "simple";
}

export const CURATED_FILLER_LIBRARY: Record<QuestionCategory, FillerPhraseOption[]> = {
  introduction: [
    { text: "Absolutely! I'd be happy to introduce myself.", tone: "any" },
    { text: "Sure, let me give you a quick introduction.", tone: "simple" },
    { text: "Of course, let me briefly share who I am.", tone: "balanced" },
    { text: "Certainly, I would be glad to introduce myself.", tone: "professional" },
  ],
  sponsorship: [
    { text: "That's a great question.", tone: "any" },
    { text: "I'd be happy to explain our approach.", tone: "balanced" },
    { text: "Certainly! Let me share how we see this collaboration.", tone: "professional" },
    { text: "Sure, let me explain how this partnership works.", tone: "simple" },
  ],
  experience: [
    { text: "Of course! Let me share a little about my experience.", tone: "any" },
    { text: "Happy to walk you through my background on that.", tone: "balanced" },
    { text: "Certainly, let me share some relevant context from my work.", tone: "professional" },
    { text: "Sure, let me share what I have worked on.", tone: "simple" },
  ],
  opinion: [
    { text: "That's an interesting perspective.", tone: "any" },
    { text: "I think there are a few important points to consider.", tone: "balanced" },
    { text: "That is a very fair point to look at.", tone: "simple" },
    { text: "I appreciate that perspective; here is how I see it.", tone: "professional" },
  ],
  difficult: [
    { text: "That's a thoughtful question. Let me explain.", tone: "any" },
    { text: "Let me put that into perspective.", tone: "professional" },
    { text: "That is a fair question, let me clarify.", tone: "simple" },
    { text: "Good question—let me share the clearest answer I can.", tone: "balanced" },
  ],
  neutral: [
    { text: "Sure, let me address that directly.", tone: "any" },
    { text: "Of course, happy to clarify that for you.", tone: "balanced" },
    { text: "Certainly, let me share the details on that.", tone: "professional" },
    { text: "Sure, let me explain that clearly.", tone: "simple" },
  ],
};

const CATEGORY_PATTERNS: Array<{ category: QuestionCategory; patterns: string[] }> = [
  {
    category: "introduction",
    patterns: [
      "introduce yourself",
      "about yourself",
      "about you",
      "who are you",
      "who you are",
      "your background",
      "what do you do",
      "walk me through your",
    ],
  },
  {
    category: "sponsorship",
    patterns: [
      "sponsor",
      "sponsorship",
      "collaborat",
      "partner",
      "partnership",
      "deliverable",
      "brand",
      "benefit",
      "tier",
    ],
  },
  {
    category: "difficult",
    patterns: [
      "budget",
      "cost",
      "pricing",
      "price",
      "guarantee",
      "roi",
      "concern",
      "risk",
      "challenge",
      "why should we",
      "problem",
      "refuse",
    ],
  },
  {
    category: "experience",
    patterns: [
      "experience",
      "worked on",
      "previous",
      "past event",
      "project",
      "handled",
      "built",
      "track record",
    ],
  },
  {
    category: "opinion",
    patterns: [
      "what do you think",
      "your opinion",
      "your view",
      "perspective",
      "how do you see",
      "do you agree",
      "thoughts on",
    ],
  },
];

const UNCLEAR_FILLER_ONLY = new Set([
  "uh",
  "um",
  "er",
  "ah",
  "hmm",
  "yeah",
  "yes",
  "ok",
  "okay",
  "so",
  "well",
  "like",
  "hi",
  "hello",
]);

export function detectQuestionCategory(text: string): QuestionCategory | null {
  const cleaned = text.trim().toLowerCase();
  if (!cleaned) return null;

  const words = cleaned.split(/\s+/).filter(Boolean);
  const meaningful = words.filter(
    (w) => !UNCLEAR_FILLER_ONLY.has(w.replace(/[^\w]/g, ""))
  );
  if (words.length < 3 || meaningful.length < 2) {
    return null;
  }

  for (const rule of CATEGORY_PATTERNS) {
    if (rule.patterns.some((p) => cleaned.includes(p))) {
      return rule.category;
    }
  }

  // Only emit neutral starter once enough context is heard so partial intros aren't mislabeled
  const looksLikeQuestion =
    cleaned.includes("?") ||
    /^(what|how|why|when|where|who|which|can|could|would|will|do|does|tell|explain)\b/.test(
      cleaned
    );
  if (words.length >= 7 || (looksLikeQuestion && cleaned.includes("?"))) {
    return "neutral";
  }

  return null;
}

export function selectProfessionalStarter(params: {
  text: string;
  recentPhrases: string[];
  formality?: FormalityLevel;
  complexity?: EnglishComplexity;
}): { category: QuestionCategory; phrase: string } | null {
  const category = detectQuestionCategory(params.text);
  if (!category) return null;

  const candidates = CURATED_FILLER_LIBRARY[category];
  const recentSet = new Set(params.recentPhrases);

  let desiredTone: FillerPhraseOption["tone"] = "balanced";
  if (params.complexity === "simple" || params.formality === "casual") {
    desiredTone = "simple";
  } else if (
    params.formality === "professional" ||
    params.formality === "formal" ||
    params.complexity === "executive"
  ) {
    desiredTone = "professional";
  }

  // Prefer unused phrases matching the profile's tone first, then any unused phrase
  const unused = candidates.filter((c) => !recentSet.has(c.text));
  const pool = unused.length > 0 ? unused : candidates;

  const toneMatch =
    pool.find((c) => c.tone === desiredTone) ||
    pool.find((c) => c.tone === "any") ||
    pool[0];

  return {
    category,
    phrase: toneMatch.text,
  };
}
