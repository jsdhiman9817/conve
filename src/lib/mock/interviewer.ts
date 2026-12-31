import type { MockTurn } from "@/types/domain";

export type InterviewSessionMode = "host_interviewer" | "practice_candidate";

export type EnglishLevelId = "easy" | "natural" | "executive";

export type InterviewPhaseId =
  | "intro"
  | "role_deep_dive"
  | "behavioral_hr"
  | "candidate_qa";

export interface InterviewPhaseMeta {
  id: InterviewPhaseId;
  label: string;
  guidance: string;
}

export const INTERVIEW_PHASES: InterviewPhaseMeta[] = [
  {
    id: "intro",
    label: "1. Intro & Fit",
    guidance:
      "Warm greeting, candidate introduction, and 1-2 short motivation questions ('Why this role?', 'Why our organization?').",
  },
  {
    id: "role_deep_dive",
    label: "2. Role & Skills",
    guidance:
      "Strict role-specific technical, marketing, product, or operational questions matching the exact Applied Role, Role Description, and Focus Topics. Mix short crisp questions with 1-2 medium depth scenario questions.",
  },
  {
    id: "behavioral_hr",
    label: "3. HR & Conflict",
    guidance:
      "Teamwork, conflict resolution (e.g., two team members disagree), handling feedback/criticism, ownership under pressure, and culture fit.",
  },
  {
    id: "candidate_qa",
    label: "4. Candidate Q&A",
    guidance:
      "Invite candidate questions ('Any questions from your side?') and answer any questions they ask about the role or organization accurately using verified facts.",
  },
];

export const ENGLISH_LEVEL_OPTIONS: Array<{
  id: EnglishLevelId;
  label: string;
  promptHint: string;
}> = [
  {
    id: "easy",
    label: "Easy / Simple English",
    promptHint:
      "Use very simple, everyday, short English sentences with easy vocabulary so anyone can understand and speak comfortably.",
  },
  {
    id: "natural",
    label: "Natural Conversational",
    promptHint:
      "Use warm, natural, everyday spoken English like a real person talking in a friendly meeting.",
  },
  {
    id: "executive",
    label: "Professional / Executive",
    promptHint:
      "Use crisp, polished executive English while still sounding human and conversational.",
  },
];

export type InterviewStyleId =
  | "realistic"
  | "supportive"
  | "challenging"
  | "rapid_fire";

export const INTERVIEW_STYLE_OPTIONS: Array<{
  id: InterviewStyleId;
  label: string;
  promptHint: string;
}> = [
  {
    id: "realistic",
    label: "Realistic Company Interview",
    promptHint:
      "Conduct a structured, real-company interview. Acknowledge answers in 1-2 neutral words max (no flattery or praise) and ask crisp follow-ups based closely on what was just said.",
  },
  {
    id: "supportive",
    label: "Warm & Welcoming",
    promptHint:
      "Keep a calm, respectful conversational tone without over-praising answers; acknowledge in 1-2 words max and ask clear, structured questions one at a time.",
  },
  {
    id: "challenging",
    label: "Deep-Dive / Probe",
    promptHint:
      "Challenge vague claims politely and push for concrete examples, numbers, ownership, or edge cases.",
  },
  {
    id: "rapid_fire",
    label: "Rapid Screening",
    promptHint:
      "Keep questions short, crisp, and fast-paced to evaluate core fit quickly.",
  },
];

export function composeInterviewerBrief(input: {
  interviewMode?: InterviewSessionMode;
  candidateName?: string;
  targetCompany?: string;
  roleDescription?: string;
  personalFocus?: string;
  focusTopics?: string;
  interviewStyle?: InterviewStyleId;
  englishLevel?: EnglishLevelId;
  durationMinutes?: number;
  allowHinglish?: boolean;
  customDetails?: string;
}): string {
  const lines: string[] = [];
  const mode: InterviewSessionMode = input.interviewMode || "host_interviewer";
  const candidate = input.candidateName?.trim();
  const company = input.targetCompany?.trim();
  const roleDesc = input.roleDescription?.trim();
  const personal = input.personalFocus?.trim();
  const topics = input.focusTopics?.trim();
  const style = input.interviewStyle || "realistic";
  const eng = input.englishLevel || "easy";
  const duration = input.durationMinutes && input.durationMinutes > 0
    ? Math.round(input.durationMinutes)
    : 15;
  const allowHinglish = input.allowHinglish !== false;
  const details = input.customDetails?.trim();

  lines.push(
    `Mode: ${mode === "host_interviewer" ? "Host Interviewer" : "Practice Candidate"}`
  );
  if (candidate) lines.push(`Candidate: ${candidate}`);
  if (company) lines.push(`Company/Context: ${company}`);
  if (roleDesc) lines.push(`Role Description: ${roleDesc.replace(/\r?\n/g, " ")}`);
  if (personal) lines.push(`Personal & Mindset: ${personal.replace(/\r?\n/g, " ")}`);
  if (topics) lines.push(`Focus Topics: ${topics}`);
  lines.push(`Duration: ${duration} mins`);
  lines.push(`Hinglish: ${allowHinglish ? "Yes" : "No"}`);
  const styleMeta = INTERVIEW_STYLE_OPTIONS.find((s) => s.id === style);
  if (styleMeta) lines.push(`Style: ${styleMeta.label}`);
  const engMeta = ENGLISH_LEVEL_OPTIONS.find((e) => e.id === eng);
  if (engMeta) lines.push(`English: ${engMeta.label}`);
  if (details) {
    const cleanDetails = details.replace(/\r\n/g, "\n").trim();
    const detailLines = cleanDetails.split("\n");
    lines.push(`Details: ${detailLines[0] ?? ""}`);
    for (const extraLine of detailLines.slice(1)) {
      lines.push(extraLine);
    }
  }

  return lines.join("\n");
}

export function parseInterviewerBrief(rawNotes: string): {
  interviewMode: InterviewSessionMode;
  candidateName: string;
  targetCompany: string;
  roleDescription: string;
  personalFocus: string;
  focusTopics: string;
  styleLabel: string;
  englishLevel: EnglishLevelId;
  durationMinutes: number;
  allowHinglish: boolean;
  extraNotes: string;
} {
  const text = (rawNotes || "").trim();
  if (!text) {
    return {
      interviewMode: "practice_candidate",
      candidateName: "",
      targetCompany: "",
      roleDescription: "",
      personalFocus: "",
      focusTopics: "",
      styleLabel: "",
      englishLevel: "easy",
      durationMinutes: 15,
      allowHinglish: true,
      extraNotes: "",
    };
  }

  let interviewMode: InterviewSessionMode = "practice_candidate";
  let candidateName = "";
  let targetCompany = "";
  let roleDescription = "";
  let personalFocus = "";
  let focusTopics = "";
  let styleLabel = "";
  let englishLevel: EnglishLevelId = "easy";
  let durationMinutes = 15;
  let allowHinglish = true;
  let inDetailsSection = false;
  const extraLines: string[] = [];

  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    if (inDetailsSection) {
      extraLines.push(trimmed);
      continue;
    }
    if (trimmed.startsWith("Mode:")) {
      const val = trimmed.slice("Mode:".length).trim().toLowerCase();
      interviewMode = val.includes("host")
        ? "host_interviewer"
        : "practice_candidate";
    } else if (trimmed.startsWith("Candidate:")) {
      candidateName = trimmed.slice("Candidate:".length).trim();
    } else if (trimmed.startsWith("Company/Context:")) {
      targetCompany = trimmed.slice("Company/Context:".length).trim();
    } else if (trimmed.startsWith("Role Description:")) {
      roleDescription = trimmed.slice("Role Description:".length).trim();
    } else if (trimmed.startsWith("Personal & Mindset:")) {
      personalFocus = trimmed.slice("Personal & Mindset:".length).trim();
    } else if (trimmed.startsWith("Focus Topics:")) {
      focusTopics = trimmed.slice("Focus Topics:".length).trim();
    } else if (trimmed.startsWith("Duration:")) {
      const num = parseInt(trimmed.slice("Duration:".length).trim(), 10);
      if (Number.isFinite(num) && num >= 1 && num <= 240) {
        durationMinutes = num;
      }
    } else if (trimmed.startsWith("Hinglish:")) {
      allowHinglish = !trimmed.toLowerCase().includes("no");
    } else if (trimmed.startsWith("Style:")) {
      styleLabel = trimmed.slice("Style:".length).trim();
    } else if (trimmed.startsWith("English:")) {
      const val = trimmed.slice("English:".length).trim().toLowerCase();
      if (val.includes("easy") || val.includes("simple")) englishLevel = "easy";
      else if (val.includes("exec")) englishLevel = "executive";
      else englishLevel = "natural";
    } else if (trimmed.startsWith("Details:")) {
      inDetailsSection = true;
      const firstDetail = trimmed.slice("Details:".length).trim();
      if (firstDetail) extraLines.push(firstDetail);
    } else {
      extraLines.push(trimmed);
    }
  }

  return {
    interviewMode,
    candidateName,
    targetCompany,
    roleDescription,
    personalFocus,
    focusTopics,
    styleLabel,
    englishLevel,
    durationMinutes,
    allowHinglish,
    extraNotes: extraLines.join("\n").trim(),
  };
}

export interface BriefAnalysisResult {
  hasInstructions: boolean;
  preferredQuestions: string[];
  remainingQuestions: string[];
  coveredQuestions: string[];
  promptBlock: string;
}

const BRIEF_QUESTION_CUE_RE =
  /(?:\?$|^(?:q\d*|question\s*\d*|ask|check|probe|follow[- ]?up)\s*[:.)-]|\b(?:ask\s+about|check\s+if|confirm\s+whether|what|how|why|when|where|which|tell\s+me|explain|describe)\b)/i;

const BRIEF_NON_QUESTION_HEADER_RE =
  /^(?:questions?\s*(?:to\s+ask)?|must[- ]?ask|facts?|answers?|details?|notes?|rules?|instructions?|benefits?|perks?|stipend|timing)\s*:?\s*$/i;

/**
 * Extracts priority questions & reference facts from Additional Brief Instructions
 * and tracks which brief questions have already been covered in the session.
 */
export function analyzeBriefInstructions(
  extraNotes: string,
  askedQuestions: string[] = []
): BriefAnalysisResult {
  const cleanNotes = (extraNotes || "").trim();
  if (!cleanNotes) {
    return {
      hasInstructions: false,
      preferredQuestions: [],
      remainingQuestions: [],
      coveredQuestions: [],
      promptBlock: "",
    };
  }

  const rawLines = cleanNotes
    .split(/\r?\n|(?<=[?])\s+/)
    .map((l) => l.trim())
    .filter(Boolean);

  const preferredQuestions: string[] = [];
  let inExplicitQuestionsSection = false;

  for (const rawLine of rawLines) {
    if (BRIEF_NON_QUESTION_HEADER_RE.test(rawLine)) {
      inExplicitQuestionsSection = /question|ask/i.test(rawLine);
      continue;
    }

    const stripped = rawLine
      .replace(/^(?:[-*•]+|\d+[.)]|q\d+\s*[:.)-]?|question\s*[:.-]?)\s*/i, "")
      .trim();
    if (!stripped || stripped.length < 6) continue;

    const hasQuestionCue =
      BRIEF_QUESTION_CUE_RE.test(stripped) ||
      (inExplicitQuestionsSection &&
        !/^(?:stipend|salary|pay|hours|timing|fact|answer|note)\s*:/i.test(stripped));

    if (hasQuestionCue) {
      preferredQuestions.push(stripped);
    }
  }

  const uniquePreferred = Array.from(new Set(preferredQuestions));
  const askedTokensList = askedQuestions.map((q) => getEchoCoreTokens(q));

  const coveredQuestions: string[] = [];
  const remainingQuestions: string[] = [];

  for (const pq of uniquePreferred) {
    const pqTokens = getEchoCoreTokens(pq);
    const isCovered =
      pqTokens.length > 0 &&
      askedTokensList.some((askedToks) => {
        if (askedToks.length === 0) return false;
        let overlap = 0;
        for (const t of pqTokens) {
          if (askedToks.some((a) => tokensLooselyMatch(t, a))) overlap += 1;
        }
        return overlap / pqTokens.length >= 0.55;
      });

    if (isCovered) {
      coveredQuestions.push(pq);
    } else {
      remainingQuestions.push(pq);
    }
  }

  const sections: string[] = [
    `ADDITIONAL BRIEF INSTRUCTIONS & REFERENCE FACTS (HIGHEST PRIORITY):\n${cleanNotes}`,
  ];

  if (remainingQuestions.length > 0) {
    sections.push(
      `PRIORITY BRIEF QUESTIONS NOT ASKED YET (ASK THESE NEXT):\n${remainingQuestions
        .slice(0, 8)
        .map((q, idx) => `${idx + 1}. ${q}`)
        .join("\n")}`
    );
  } else if (uniquePreferred.length > 0) {
    sections.push(
      `BRIEF QUESTIONS STATUS: All ${uniquePreferred.length} custom brief questions have been covered. Continue probing or transition toward remaining skills / Candidate Q&A smoothly.`
    );
  }

  sections.push(
    `BRIEF FLOW & COUNTER-QUESTION RULES:
- PRIORITIZE BRIEF QUESTIONS: After personal intro, prefer asking the PRIORITY BRIEF QUESTIONS NOT ASKED YET above in natural, clear 1-3 line wording.
- SMART CROSS-QUESTIONS WITHOUT BREAKING FLOW: If the candidate mentions a concrete claim, edge case, or point worth testing like a real interviewer, ask 1 crisp follow-up probe, then seamlessly continue to the NEXT uncovered brief question.
- CLEAN CONTINUATION: If no cross-question is needed and the candidate did not ask a question back, advance straight to the next uncovered brief question.
- CANDIDATE QUESTIONS: If the candidate asks a question back, answer accurately using the facts provided in ADDITIONAL BRIEF INSTRUCTIONS above (plus verified Org facts); never invent details not present.`
  );

  return {
    hasInstructions: true,
    preferredQuestions: uniquePreferred,
    remainingQuestions,
    coveredQuestions,
    promptBlock: sections.join("\n\n"),
  };
}

/**
 * Automatically paces interview stages (Intro -> Role Skills -> HR Conflict -> Candidate Q&A)
 * across the chosen duration and question count so short/long interviews stay on schedule.
 */
export function computeInterviewPhase(params: {
  elapsedMs: number;
  durationMinutes: number;
  candidateTurnsCount: number;
}): {
  phase: InterviewPhaseMeta;
  phaseIndex: number;
  progressPct: number;
  remainingMs: number;
  isNearEnd: boolean;
} {
  const totalMs = Math.max(3, params.durationMinutes) * 60_000;
  const timeRatio = Math.min(1.2, Math.max(0, params.elapsedMs / totalMs));
  // Combine time progression with conversational progression so quick Q&As also advance smoothly
  const turnRatio = Math.min(1, params.candidateTurnsCount / 8);
  const effectiveRatio = Math.max(timeRatio, turnRatio * 0.85);

  let phaseIndex = 0;
  if (effectiveRatio >= 0.85) {
    phaseIndex = 3; // candidate_qa
  } else if (effectiveRatio >= 0.62) {
    phaseIndex = 2; // behavioral_hr
  } else if (effectiveRatio >= 0.16 || params.candidateTurnsCount >= 2) {
    phaseIndex = 1; // role_deep_dive
  }

  return {
    phase: INTERVIEW_PHASES[phaseIndex],
    phaseIndex,
    progressPct: Math.min(100, Math.round(timeRatio * 100)),
    remainingMs: Math.max(0, totalMs - params.elapsedMs),
    isNearEnd: timeRatio >= 0.85,
  };
}

/**
 * Tighter pause-hold tuned specifically for live speech-to-question responsiveness:
 * Web Speech / Deepgram already fire `final` after endpointing, so keep extra wait minimal.
 */
export function computeInterviewerHoldMs(
  text: string,
  options?: { turboMode?: boolean; speechFinal?: boolean }
): number {
  const cleaned = text.trim();
  const isTrailingConj = /\b(and|or|so|because|but|like|about|with)\s*$/i.test(
    cleaned
  );
  if (options?.turboMode) {
    if (!cleaned) return 100;
    if (isTrailingConj) return 400;
    if (options.speechFinal || cleaned.endsWith("?") || cleaned.endsWith(".")) {
      return 100;
    }
    return 150;
  }

  if (!cleaned) return 450;
  if (isTrailingConj) {
    return 950;
  }
  if (cleaned.endsWith("?") || cleaned.endsWith(".")) {
    return 450;
  }
  return 650;
}

export function getLatestInterviewerQuestion(turns: MockTurn[]): {
  questionTurn: MockTurn | null;
  questionNumber: number;
} {
  const partnerTurns = turns.filter((t) => t.speaker === "partner");
  return {
    questionTurn: partnerTurns[partnerTurns.length - 1] ?? null,
    questionNumber: partnerTurns.length,
  };
}

export function combineSpokenAnswer(confirmed: string, interim: string): string {
  const cleanConfirmed = confirmed.trim();
  const cleanInterim = interim.trim();
  if (!cleanConfirmed) return cleanInterim;
  if (!cleanInterim) return cleanConfirmed;
  return `${cleanConfirmed} ${cleanInterim}`;
}

export function splitQuestionAndNote(rawText: string): {
  nextQuestion: string;
  assessmentNote: string;
} {
  const cleaned = rawText
    .replace(/^(Interviewer|Question|Next Question)\s*:\s*/i, "")
    .trim();
  if (!cleaned) {
    return { nextQuestion: "", assessmentNote: "" };
  }

  const noteMatch = cleaned.match(/\n+\s*(?:Note|Signal|Assessment)\s*:\s*([\s\S]*)$/i);
  if (!noteMatch || noteMatch.index === undefined) {
    return { nextQuestion: cleaned, assessmentNote: "" };
  }

  const questionPart = cleaned.slice(0, noteMatch.index).trim();
  const notePart = (noteMatch[1] || "").trim();
  return {
    nextQuestion: questionPart || cleaned,
    assessmentNote: notePart,
  };
}

export type AnswerReactionStatus =
  | "appreciated"
  | "corrected"
  | "candidate_question"
  | "repeat"
  | "greeting"
  | "followup";

export interface CandidateScorecard {
  overall_score: number;
  recommendation: "Strong Hire" | "Hire" | "Hold / Follow-up" | "No Hire";
  categories: {
    intro_motivation: number;
    role_skills: number;
    behavioral_conflict: number;
    communication: number;
  };
  strengths: string[];
  concerns: string[];
  summary: string;
}

const PRAISE_PREFIX_PATTERNS: RegExp[] = [
  /^(?:that(?:'s| is| was| sounds)|this is|it(?:'s| is))\s+(?:a\s+)?(?:really\s+|very\s+|super\s+|truly\s+)?(?:great|awesome|amazing|impressive|wonderful|fantastic|solid|nice|excellent|good|insightful|thoughtful|strong|brilliant|clear)\b[^.!?]*[.!]\s+/i,
  /^(?:great|awesome|amazing|wonderful|fantastic|impressive|excellent|solid|nice)\s+(?:job|work|answer|point|approach|explanation|example|overview|summary|start|initiative|leadership)\b[^.!?]*[.!]\s+/i,
  /^i\s+(?:really\s+)?(?:like|love|appreciate|admire)\s+(?:that|how|your)\b[^.!?]*[.!]\s+/i,
  /^(?:thank you|thanks)(?:\s+so much)?\s+for\s+sharing\b[^.!?]*[.!]\s+/i,
  /^(?:well\s+(?:done|said|explained)|kudos|love\s+that)\b[^.!?]*[.!]\s+/i,
];

const SHORT_NEUTRAL_ACK_RE =
  /^(?:got it|okay|ok|makes sense|fair enough|understood|right|noted|sure|theek hai|samajh gaya|sahi hai)\b/i;

/**
 * Replaces unsolicited multi-word flattery openers with a crisp 1-2 word
 * interviewer acknowledgment while preserving factual corrections, repeat clarifications, and Q&A answers.
 */
export function condenseInterviewerReaction(
  text: string,
  reactionStatus: AnswerReactionStatus = "followup"
): string {
  const trimmed = text.trim();
  if (
    !trimmed ||
    reactionStatus === "candidate_question" ||
    reactionStatus === "corrected" ||
    reactionStatus === "repeat"
  ) {
    return trimmed;
  }

  for (const pattern of PRAISE_PREFIX_PATTERNS) {
    const match = trimmed.match(pattern);
    if (match) {
      const remainder = trimmed.slice(match[0].length).trim();
      if (remainder.length >= 10) {
        if (SHORT_NEUTRAL_ACK_RE.test(remainder)) {
          return remainder;
        }
        return `Got it. ${remainder}`;
      }
    }
  }

  return trimmed;
}

export function isSimpleGreetingReply(text: string): boolean {
  const clean = text.trim();
  if (!clean || !/[a-z]/i.test(clean)) return false;
  if (clean.split(/\s+/).length > 16) return false;
  const remainder = clean
    .replace(/[.,!?;:]+/g, " ")
    .replace(
      /\b(?:good\s+(?:morning|afternoon|evening)|nice\s+to\s+meet\s+you|pleasure\s+to\s+meet\s+you|glad\s+to\s+be\s+here|how\s+(?:are|r)\s+(?:you|u)(?:\s+doing)?|how(?:'s|\s+is)\s+it\s+going|how\s+about\s+you|what\s+about\s+you|aap\s+kaise\s+hain|kaise\s+hain|main\s+theek\s+hoon|theek\s+hoon|thank\s+you|so\s+much|all\s+good|yes\s+sir|yes\s+ma'?am)\b/gi,
      ""
    )
    .replace(
      /\b(?:i(?:'?m|\s+am)\s+)?doing\s+(?:good|fine|great|well|awesome|okay|ok)\b/gi,
      ""
    )
    .replace(
      /\bi(?:'?m|\s+am)\s+(?:good|fine|great|well|awesome|okay|ok|ready)\b/gi,
      ""
    )
    .replace(
      /\b(?:hi+|hello|hey|namaste|sir|ma'?am|yes|yeah|haan|ji|bilkul|fine|good|great|well|ready|thanks?|and|too|here)\b/gi,
      ""
    )
    .trim();
  return remainder.length === 0;
}

export function buildGreetingToIntroReply(params: {
  utterance: string;
  role: string;
  company?: string;
  candidateName?: string;
  englishLevel?: EnglishLevelId;
  allowHinglish?: boolean;
}): string {
  const clean = params.utterance.trim();
  const askedHowAreYou =
    /\b(?:how\s+(?:are|r)\s+(?:you|u)(?:\s+doing)?|how(?:'s|\s+is)\s+it\s+going|how\s+about\s+you|what\s+about\s+you|aap\s+kaise|kaise\s+hain)\b/i.test(
      clean
    );
  const usedHindi =
    params.allowHinglish !== false &&
    /\b(?:aap|kaise|hain|theek|haan|ji|main|hoon)\b/i.test(clean);

  const companySuffix = params.company?.trim()
    ? ` at ${params.company.trim()}`
    : "";
  const roleLabel = params.role.trim() || "this role";
  const namePrefix = params.candidateName?.trim()
    ? `${params.candidateName.trim()}, `
    : "";

  if (usedHindi) {
    return `${askedHowAreYou ? "Main bilkul badhiya hoon, poochne ke liye shukriya! " : "Badhiya. "}To start, ${namePrefix}thoda apna introduction dijiye—aapka college ya current work aur ${roleLabel}${companySuffix} mein aap kyun interested hain?`;
  }

  const greetingAck = askedHowAreYou
    ? "I'm doing great, thanks for asking! "
    : "Glad to hear that. ";

  if (params.englishLevel === "executive") {
    return `${greetingAck}To kick things off, ${namePrefix}could you give me a quick introduction—your background, current work or studies, and what brings you to ${roleLabel}${companySuffix}?`;
  }

  return `${greetingAck}To start, ${namePrefix}please introduce yourself—tell me about your background, college or work, and why you want the ${roleLabel} role${companySuffix}.`;
}

export function buildInstantInterviewerStarter(params: {
  utterance: string;
  hasAskedInterviewQuestion: boolean;
  currentQuestion?: string;
  role: string;
  company?: string;
  candidateName?: string;
  englishLevel?: EnglishLevelId;
  allowHinglish?: boolean;
}): string | null {
  const clean = params.utterance.trim();
  if (!clean) return null;

  if (!params.hasAskedInterviewQuestion && isSimpleGreetingReply(clean)) {
    return buildGreetingToIntroReply({
      utterance: clean,
      role: params.role,
      company: params.company,
      candidateName: params.candidateName,
      englishLevel: params.englishLevel,
      allowHinglish: params.allowHinglish,
    });
  }

  if (
    params.currentQuestion &&
    /\b(?:repeat|again|pardon|didn'?t\s+(?:hear|catch|get)|can'?t\s+understand|samajh\s+nahi|dobara|phir\s+se)\b/i.test(
      clean
    ) &&
    clean.split(/\s+/).length <= 16
  ) {
    return `Sure — let me repeat that: ${params.currentQuestion}`;
  }

  return "Got it — forming the next follow-up question based on what you shared...";
}

const ECHO_FILLER_STOPWORDS = new Set([
  "a",
  "an",
  "the",
  "to",
  "of",
  "in",
  "on",
  "for",
  "and",
  "or",
  "is",
  "are",
  "am",
  "was",
  "were",
  "do",
  "does",
  "did",
  "be",
  "been",
  "with",
  "at",
  "as",
  "by",
  "from",
  "this",
  "that",
  "it",
  "so",
  "ok",
  "okay",
  "alright",
  "right",
  "now",
  "please",
  "just",
  "basically",
  "actually",
  "um",
  "uh",
  "well",
  "yeah",
  "yes",
  "no",
  "hey",
  "hi",
  "hello",
  "sir",
  "maam",
  "listen",
  "like",
  "can",
  "could",
  "would",
  "will",
  "should",
]);

function normalizeEchoText(text: string): string {
  return text
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function getEchoCoreTokens(text: string): string[] {
  return normalizeEchoText(text)
    .split(" ")
    .filter((w) => w.length >= 2 && !ECHO_FILLER_STOPWORDS.has(w));
}

function boundedEditDistance(a: string, b: string): number {
  if (a === b) return 0;
  if (Math.abs(a.length - b.length) > 2) return 3;
  const prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  const curr = new Array<number>(b.length + 1).fill(0);
  for (let i = 1; i <= a.length; i++) {
    curr[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(curr[j - 1] + 1, prev[j] + 1, prev[j - 1] + cost);
    }
    for (let j = 0; j <= b.length; j++) prev[j] = curr[j];
  }
  return prev[b.length];
}

function tokensLooselyMatch(a: string, b: string): boolean {
  if (a === b) return true;
  if (a.length >= 4 && b.length >= 4 && (a.startsWith(b) || b.startsWith(a))) {
    return true;
  }
  const maxDist = Math.min(a.length, b.length) >= 6 ? 2 : Math.min(a.length, b.length) >= 4 ? 1 : 0;
  return maxDist > 0 && boundedEditDistance(a, b) <= maxDist;
}

/**
 * Detects when the Host Interviewer is speaking/reading the AI-suggested question
 * aloud to the candidate (even with minor word changes or STT noise) so it is NOT
 * sent back to the AI as a candidate answer.
 */
export function isInterviewerReadingOwnQuestion(
  spokenText: string,
  displayedQuestions: Array<string | null | undefined>
): boolean {
  const clean = spokenText.trim();
  if (!clean) return false;

  // Never suppress explicit repeat / clarification requests from the candidate
  if (
    /\b(?:repeat|again|pardon|didn'?t\s+(?:hear|catch|get)|can'?t\s+understand|not\s+clear|samajh|dobara|phir\s+se)\b/i.test(
      clean
    )
  ) {
    return false;
  }

  const spokenNorm = normalizeEchoText(clean);
  const spokenWordCount = spokenNorm ? spokenNorm.split(" ").length : 0;
  if (spokenWordCount < 2) return false;

  // Protect genuine first-person candidate answers echoing 1-2 question words
  const looksLikeCandidateAnswer =
    /\b(?:i\s+(?:am|have|worked|built|did|studied|graduated|handled|managed|used|created|think|feel|was)|i'?m\s+(?:from|working|currently|studying|a\s+)|my\s+(?:name|college|university|work|project|team|role|background|experience|strength))\b/i.test(
      clean
    );
  const hasInterviewerFraming =
    /\b(?:you|your|yourself|tell\s+me|introduce\s+yourself|walk\s+me|explain|describe|could\s+you|can\s+you|would\s+you|how\s+(?:do|did|would)\s+you|what\s+(?:is|was|did|would)\s+you)\b/i.test(
      clean
    );
  if (looksLikeCandidateAnswer && !hasInterviewerFraming) {
    return false;
  }

  const spokenTokens = getEchoCoreTokens(clean);

  for (const candidateQ of displayedQuestions) {
    const qRaw = candidateQ?.trim();
    if (!qRaw) continue;

    const qNorm = normalizeEchoText(qRaw);
    if (!qNorm) continue;

    // 1. Direct chunked reading / substring match inside suggested question
    if (spokenWordCount >= 3 && spokenNorm.length >= 12 && qNorm.includes(spokenNorm)) {
      return true;
    }

    if (spokenTokens.length < 3) continue;
    const qTokens = getEchoCoreTokens(qRaw);
    if (qTokens.length === 0) continue;

    let matchedCount = 0;
    for (const sTok of spokenTokens) {
      if (qTokens.some((qTok) => tokensLooselyMatch(sTok, qTok))) {
        matchedCount += 1;
      }
    }

    const containment = matchedCount / spokenTokens.length;
    const novelCount = spokenTokens.length - matchedCount;

    if (spokenTokens.length >= 4 && containment >= 0.6 && novelCount <= 3) {
      return true;
    }
    if (
      spokenTokens.length === 3 &&
      matchedCount === 3 &&
      (qNorm.includes(spokenTokens.join(" ")) || qTokens.length <= 5)
    ) {
      return true;
    }

    // 2. Fuzzy paraphrase with bigram anchoring (handles 1-3 words rephrased/dropped)
    if (spokenTokens.length >= 5 && containment >= 0.55 && novelCount <= 4) {
      let sharedBigrams = 0;
      for (let i = 0; i < spokenTokens.length - 1; i++) {
        const bg = `${spokenTokens[i]} ${spokenTokens[i + 1]}`;
        if (qNorm.includes(bg)) sharedBigrams += 1;
      }
      if (sharedBigrams >= 2) {
        return true;
      }
    }
  }

  return false;
}

export function buildAdaptivePlaybookDirective(params: {
  playbookText?: string;
  likedQuestions?: string[];
  skippedQuestions?: string[];
}): string {
  const blocks: string[] = [];
  if (params.playbookText?.trim()) {
    blocks.push(
      `LEARNED INTERVIEWER PLAYBOOK FROM PRIOR SESSIONS:\n${params.playbookText.trim().slice(0, 900)}`
    );
  }
  if (params.likedQuestions && params.likedQuestions.length > 0) {
    blocks.push(
      `PREFERRED QUESTION EXAMPLES (Interviewer liked this style & depth — match it):\n${params.likedQuestions
        .slice(-4)
        .map((q) => `- ${q}`)
        .join("\n")}`
    );
  }
  if (params.skippedQuestions && params.skippedQuestions.length > 0) {
    blocks.push(
      `REJECTED / SKIPPED QUESTIONS (Avoid similar phrasing or shallow angles):\n${params.skippedQuestions
        .slice(-4)
        .map((q) => `- ${q}`)
        .join("\n")}`
    );
  }
  return blocks.join("\n\n");
}

/**
 * Parses natural streamed interviewer turns containing optional trailing
 * `Status: Appreciated | Corrected | Candidate Question | Repeat | Greeting | Follow-up` and `Note: ...` metadata.
 */
export function parseLiveInterviewerOutput(rawText: string): {
  spokenResponse: string;
  reactionStatus: AnswerReactionStatus;
  assessmentNote: string;
} {
  let text = rawText
    .replace(/^(Interviewer|Question|Next Question|Response)\s*:\s*/i, "")
    .trim();
  if (!text) {
    return {
      spokenResponse: "",
      reactionStatus: "followup",
      assessmentNote: "",
    };
  }

  let reactionStatus: AnswerReactionStatus = "followup";
  let assessmentNote = "";

  const noteMatch = text.match(/\n+\s*(?:Note|Signal|Assessment)\s*:\s*([\s\S]*)$/i);
  if (noteMatch && noteMatch.index !== undefined) {
    assessmentNote = (noteMatch[1] || "").trim();
    text = text.slice(0, noteMatch.index).trim();
  }

  const statusMatch = text.match(/\n+\s*Status\s*:\s*([^\n]+)$/i);
  if (statusMatch && statusMatch.index !== undefined) {
    const rawStatus = (statusMatch[1] || "").trim().toLowerCase();
    if (
      rawStatus.includes("repeat") ||
      rawStatus.includes("restate") ||
      rawStatus.includes("clarify_same")
    ) {
      reactionStatus = "repeat";
    } else if (rawStatus.includes("greet")) {
      reactionStatus = "greeting";
    } else if (
      rawStatus.includes("candidate") ||
      rawStatus.includes("asked") ||
      rawStatus.includes("answered")
    ) {
      reactionStatus = "candidate_question";
    } else if (
      rawStatus.includes("apprec") ||
      rawStatus.includes("good") ||
      rawStatus.includes("strong")
    ) {
      reactionStatus = "appreciated";
    } else if (
      rawStatus.includes("correct") ||
      rawStatus.includes("clarif") ||
      rawStatus.includes("wrong")
    ) {
      reactionStatus = "corrected";
    } else {
      reactionStatus = "followup";
    }
    text = text.slice(0, statusMatch.index).trim();
  }

  // Strip incomplete trailing Status:/Note: prefix while tokens are still streaming
  text = text.replace(/\n+\s*(?:Statu?s?|No?t?e?)\s*:?\s*$/i, "").trim();

  return {
    spokenResponse: condenseInterviewerReaction(text, reactionStatus),
    reactionStatus,
    assessmentNote,
  };
}
