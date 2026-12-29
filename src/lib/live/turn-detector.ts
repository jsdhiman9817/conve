export type SemanticCheckpointStage =
  | "ignore"
  | "topic_only"
  | "stage_a_instant_draft"
  | "stage_b_refine"
  | "stage_b_final";

export interface TurnTriggerDecision {
  shouldTrigger: boolean;
  stage: SemanticCheckpointStage;
  detectedTopic: string;
  reason:
    | "final_utterance"
    | "question_detected"
    | "sufficient_partial_context"
    | "semantic_shift_refine"
    | "topic_forming"
    | "insufficient_context"
    | "ambiguous_filler"
    | "duplicate_context";
}

const QUESTION_START_REGEX =
  /^(what|how|why|when|where|who|which|can|could|would|will|do|does|did|is|are|have|has|tell me|explain|share|walk me through|kya|kaise|kyun|kab)\b/i;

const FILLER_ONLY_WORDS = new Set([
  "uh",
  "um",
  "er",
  "ah",
  "hmm",
  "yeah",
  "yes",
  "okay",
  "ok",
  "so",
  "well",
  "like",
  "actually",
  "basically",
  "right",
  "hello",
  "hi",
  "hey",
]);

const STOPWORDS = new Set([
  "the",
  "a",
  "an",
  "is",
  "are",
  "am",
  "to",
  "of",
  "in",
  "on",
  "for",
  "and",
  "or",
  "but",
  "with",
  "that",
  "this",
  "it",
  "you",
  "we",
  "they",
  "i",
  "uh",
  "um",
  "like",
  "so",
  "just",
  "well",
  "your",
  "our",
  "from",
]);

const TOPIC_RULES: Array<{ topic: string; keywords: string[] }> = [
  {
    topic: "Budget & Commercials",
    keywords: [
      "budget",
      "cost",
      "price",
      "pricing",
      "fee",
      "amount",
      "invest",
      "money",
      "package",
      "discount",
    ],
  },
  {
    topic: "Audience & Reach",
    keywords: [
      "audience",
      "attendee",
      "member",
      "community",
      "reach",
      "student",
      "developer",
      "people",
      "footfall",
      "demographic",
    ],
  },
  {
    topic: "Event & Timeline",
    keywords: [
      "event",
      "summit",
      "conference",
      "date",
      "when",
      "timeline",
      "schedule",
      "venue",
      "month",
      "deadline",
    ],
  },
  {
    topic: "Sponsorship & Collaboration",
    keywords: [
      "sponsor",
      "sponsorship",
      "collaborat",
      "partner",
      "partnership",
      "brand",
      "benefit",
      "deliverable",
      "tier",
      "association",
    ],
  },
  {
    topic: "Organization & Background",
    keywords: [
      "about",
      "ergons",
      "company",
      "organization",
      "team",
      "mission",
      "background",
      "introduce",
      "yourself",
      "experience",
    ],
  },
  {
    topic: "Product & Technical",
    keywords: [
      "product",
      "service",
      "architecture",
      "system",
      "feature",
      "build",
      "stack",
      "project",
      "technical",
    ],
  },
];

export function detectConversationTopic(text: string): string {
  const lower = text.toLowerCase();
  for (const rule of TOPIC_RULES) {
    if (rule.keywords.some((kw) => lower.includes(kw))) {
      return rule.topic;
    }
  }
  return "General Discussion";
}

export function tokenizeContentWords(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^\w\s?]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length > 1 && !STOPWORDS.has(w));
}

function isAmbiguousOrFillerOnly(words: string[]): boolean {
  if (words.length === 0) return true;
  const nonFiller = words.filter(
    (w) => !FILLER_ONLY_WORDS.has(w.toLowerCase().replace(/[^\w]/g, ""))
  );
  return nonFiller.length <= 1;
}

/**
 * Evaluates incoming partial or final speech at semantic checkpoints
 * instead of firing LLM generations on every word or audio chunk.
 */
export function evaluateSemanticCheckpoint(params: {
  text: string;
  isFinal: boolean;
  confidence?: number;
  stageADraftedForUtterance: boolean;
  lastDraftInput: string;
}): TurnTriggerDecision {
  const cleaned = params.text.trim();
  const detectedTopic = detectConversationTopic(cleaned);

  if (!cleaned) {
    return {
      shouldTrigger: false,
      stage: "ignore",
      detectedTopic,
      reason: "insufficient_context",
    };
  }

  if (cleaned === params.lastDraftInput.trim() && !params.isFinal) {
    return {
      shouldTrigger: false,
      stage: "ignore",
      detectedTopic,
      reason: "duplicate_context",
    };
  }

  if (
    params.confidence !== undefined &&
    params.confidence > 0 &&
    params.confidence < 0.45 &&
    !params.isFinal
  ) {
    return {
      shouldTrigger: false,
      stage: "topic_only",
      detectedTopic,
      reason: "insufficient_context",
    };
  }

  const words = cleaned.split(/\s+/).filter(Boolean);
  const contentWords = tokenizeContentWords(cleaned);
  const looksLikeQuestion =
    cleaned.includes("?") || QUESTION_START_REGEX.test(cleaned);

  if (params.isFinal) {
    if (
      words.length >= 3 ||
      contentWords.length >= 2 ||
      (looksLikeQuestion && words.length >= 2)
    ) {
      return {
        shouldTrigger: true,
        stage: "stage_b_final",
        detectedTopic,
        reason: "final_utterance",
      };
    }
    return {
      shouldTrigger: false,
      stage: "ignore",
      detectedTopic,
      reason: "insufficient_context",
    };
  }

  if (isAmbiguousOrFillerOnly(words)) {
    return {
      shouldTrigger: false,
      stage: "topic_only",
      detectedTopic,
      reason: "ambiguous_filler",
    };
  }

  // Stage A has already fired for this active utterance: only trigger Stage B refinement
  // on material semantic checkpoints, never on every new word!
  if (params.stageADraftedForUtterance) {
    if (hasMaterialTopicShift(params.lastDraftInput, cleaned)) {
      return {
        shouldTrigger: true,
        stage: "stage_b_refine",
        detectedTopic,
        reason: "semantic_shift_refine",
      };
    }
    return {
      shouldTrigger: false,
      stage: "topic_only",
      detectedTopic,
      reason: "insufficient_context",
    };
  }

  // Stage A Instant Draft checkpoint: forming question or meaningful phrase
  if (looksLikeQuestion && words.length >= 4 && contentWords.length >= 2) {
    return {
      shouldTrigger: true,
      stage: "stage_a_instant_draft",
      detectedTopic,
      reason: "question_detected",
    };
  }

  if (words.length >= 6 && contentWords.length >= 3) {
    return {
      shouldTrigger: true,
      stage: "stage_a_instant_draft",
      detectedTopic,
      reason: "sufficient_partial_context",
    };
  }

  return {
    shouldTrigger: false,
    stage: "topic_only",
    detectedTopic,
    reason: "topic_forming",
  };
}

export function evaluateEarlyDraftTrigger(params: {
  text: string;
  isFinal: boolean;
  confidence?: number;
  lastTriggeredText: string;
}): TurnTriggerDecision {
  return evaluateSemanticCheckpoint({
    text: params.text,
    isFinal: params.isFinal,
    confidence: params.confidence,
    stageADraftedForUtterance: false,
    lastDraftInput: params.lastTriggeredText,
  });
}

/**
 * Determines whether an updated partial transcript introduces a material
 * semantic shift (>= 5 new content words or newly completed question clause)
 * warranting a Stage B refinement rather than waiting for final utterance.
 */
export function hasMaterialTopicShift(
  previousDraftInput: string,
  newTranscriptText: string
): boolean {
  const prev = previousDraftInput.trim();
  const next = newTranscriptText.trim();
  if (!prev) return true;
  if (next === prev) return false;

  const prevWords = tokenizeContentWords(prev);
  const nextWords = tokenizeContentWords(next);

  // Keep stability on small incremental continuations
  if (next.startsWith(prev) && nextWords.length - prevWords.length <= 3) {
    return false;
  }

  const prevSet = new Set(prevWords);
  const addedContentWords = nextWords.filter((w) => !prevSet.has(w));
  const newlyCompletedQuestion = !prev.includes("?") && next.includes("?");

  return newlyCompletedQuestion || addedContentWords.length >= 5;
}

const CONTINUATION_START_REGEX =
  /^(and|also|plus|or|but|so|actually|then|about|regarding|as well as|including|one more|another)\b/i;

/**
 * Determines whether a new utterance arriving after a brief pause (~0.5-2s)
 * is a continuation of the previous utterance rather than a separate turn.
 */
export function shouldStitchWithPreviousUtterance(params: {
  previousText: string;
  nextText: string;
  gapMs: number;
  sameSpeaker: boolean;
}): boolean {
  if (!params.sameSpeaker) return false;
  const prev = params.previousText.trim();
  const next = params.nextText.trim();
  if (!prev || !next) return false;

  if (params.gapMs <= 2400 && CONTINUATION_START_REGEX.test(next)) {
    return true;
  }
  if (params.gapMs <= 1600 && !prev.endsWith("?")) {
    return true;
  }
  return false;
}

/**
 * How long to hold Stage B finalization after an STT final event so
 * a ~1 second mid-question pause doesn't prematurely finalize before
 * the speaker finishes ("Tell me about yourself ... and your community").
 */
export function computeFinalizeHoldMs(
  text: string,
  options?: { turboMode?: boolean; speechFinal?: boolean }
): number {
  const cleaned = text.trim();
  const isEndingPunct =
    cleaned.endsWith("?") || cleaned.endsWith(".") || cleaned.endsWith("!");
  const isTrailingConjunction = /\b(and|or|so|about|like|with|for|to)\s*$/i.test(
    cleaned
  );

  if (options?.turboMode) {
    if (!cleaned) return 100;
    if (isTrailingConjunction) return 450;
    if (options.speechFinal) return 100;
    if (isEndingPunct) return 120;
    return 150;
  }

  if (!cleaned) return 450;
  if (isTrailingConjunction) {
    return 1450;
  }
  if (cleaned.endsWith("?")) {
    return 450;
  }
  if (cleaned.endsWith(".") || cleaned.endsWith("!")) {
    return 500;
  }
  return 1200;
}

export function mergeStitchedUtterance(previousText: string, nextText: string): string {
  const prev = previousText.trim().replace(/[,\s]+$/, "");
  const next = nextText.trim();
  if (!prev) return next;
  if (!next) return prev;
  return `${prev} ${next}`;
}

/**
 * In Low-Bandwidth Mode, forwards audio chunks during speech and for a 1500ms
 * trailing hangover window (long enough for STT endpointing=800ms to fire),
 * while suppressing dead-air uploads during longer silent gaps.
 */
export function shouldForwardAudioChunk(params: {
  lowBandwidthMode: boolean;
  lastSpeechEnergyAtMs: number;
  nowMs: number;
  hangoverMs?: number;
}): boolean {
  if (!params.lowBandwidthMode) return true;
  if (params.lastSpeechEnergyAtMs <= 0) return true;
  const windowMs = params.hangoverMs ?? 1500;
  return params.nowMs - params.lastSpeechEnergyAtMs <= windowMs;
}

export function detectSlowNetworkConnection(connection?: {
  saveData?: boolean;
  effectiveType?: string;
}): boolean {
  if (!connection) return false;
  if (connection.saveData) return true;
  const effective = (connection.effectiveType || "").toLowerCase();
  return effective === "slow-2g" || effective === "2g" || effective === "3g";
}
