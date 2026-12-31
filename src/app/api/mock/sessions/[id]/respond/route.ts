import { NextResponse } from "next/server";
import { z } from "zod";
import { completeWithFailover } from "@/lib/ai/failover";
import {
  formatClassifiedKnowledge,
  formatProfileSummaryBlock,
  retrieveProfileContext,
  TRUTHFULNESS_CORE_DIRECTIVE,
} from "@/lib/knowledge/retriever";
import {
  getCachedAICredentialCandidates,
  getCachedMockSession,
  getCachedProfile,
} from "@/lib/live/context-cache";
import {
  analyzeBriefInstructions,
  condenseInterviewerReaction,
  parseInterviewerBrief,
} from "@/lib/mock/interviewer";
import { getAuthenticatedContext } from "@/lib/supabase/server";
import { safeJsonParse } from "@/lib/utils";
import type { AIProfile, MockFeedback, MockSession } from "@/types/domain";

const respondSchema = z
  .object({
    answer: z.string().max(6000).optional().default(""),
    mode: z.enum(["evaluate", "skip"]).optional().default("evaluate"),
    provider: z
      .enum(["openai", "gemini", "anthropic", "nvidia", "openai_compatible"])
      .optional(),
    model: z.string().max(120).optional(),
  })
  .refine((d) => d.mode === "skip" || d.answer.trim().length > 0, {
    message: "Answer cannot be empty.",
  });

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { id: sessionId } = await context.params;
  const { supabase, user, configured } = await getAuthenticatedContext();
  if (!configured || !supabase) {
    return NextResponse.json({ error: "Supabase not configured." }, { status: 503 });
  }
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = await request.json().catch(() => null);
  const parsed = respondSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid answer payload." }, { status: 400 });
  }

  let session: MockSession | null;
  let existingTurns;
  let candidates;

  try {
    const [sessRes, turnsRes, credRes] = await Promise.all([
      getCachedMockSession(supabase, user.id, sessionId),
      supabase
        .from("mock_turns")
        .select("*")
        .eq("session_id", sessionId)
        .eq("user_id", user.id)
        .order("turn_index", { ascending: true }),
      getCachedAICredentialCandidates(
        supabase,
        user.id,
        parsed.data.provider,
        parsed.data.model
      ),
    ]);
    session = sessRes;
    existingTurns = turnsRes.data;
    candidates = credRes;
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "No AI API key configured." },
      { status: 400 }
    );
  }

  if (!session) {
    return NextResponse.json({ error: "Mock session not found." }, { status: 404 });
  }

  const turns = existingTurns ?? [];
  const lastPartnerQuestion =
    [...turns].reverse().find((t) => t.speaker === "partner")?.content ?? "";

  const [profile, contextItems] = await Promise.all([
    getCachedProfile(supabase, user.id, session.profile_id),
    retrieveProfileContext(
      supabase,
      user.id,
      session.profile_id,
      `${lastPartnerQuestion} ${parsed.data.answer} ${session.scenario_notes || ""}`,
      6
    ),
  ]);

  if (!profile) {
    return NextResponse.json({ error: "Profile not found." }, { status: 404 });
  }

  const nextIdx = turns.length;
  const brief = parseInterviewerBrief(session.scenario_notes || "");
  const isHostMode = brief.interviewMode === "host_interviewer";

  if (parsed.data.mode === "skip") {
    const askedTexts = turns
      .filter((t) => t.speaker === "partner")
      .map((t) => t.content);
    const briefAnalysis = analyzeBriefInstructions(brief.extraNotes, askedTexts);

    const skipSystemPrompt = isHostMode
      ? `You are an AI Interview Copilot assisting the human interviewer${brief.targetCompany ? ` from ${brief.targetCompany}` : ""}.
The candidate${brief.candidateName ? ` (${brief.candidateName})` : ""} is applying for: ${session.counterpart_role}.
Generate ONE crisp, unasked question (1–2 short lines max) ready for the human interviewer to ask right now. No praise or prefixes.

${briefAnalysis.promptBlock || `INTERVIEW BRIEF:\n${session.scenario_notes || "Standard interview."}`}

ORGANIZATION CONTEXT:
${formatProfileSummaryBlock(profile as AIProfile)}

KNOWLEDGE CONTEXT:
${formatClassifiedKnowledge(contextItems)}

ALREADY ASKED:
${turns
  .filter((t) => t.speaker === "partner")
  .map((t) => `- ${t.content}`)
  .join("\n")}`
      : `You are acting as a live ${session.counterpart_role} interviewing the user.
The user asked for a different question. Ask ONE crisp, natural, unasked question tailored to their background and interviewer brief. Keep it 1-2 sentences.

INTERVIEWER BRIEF:
${session.scenario_notes || "Standard realistic conversation."}

PROFILE SUMMARY:
${formatProfileSummaryBlock(profile as AIProfile)}

KNOWLEDGE CONTEXT:
${formatClassifiedKnowledge(contextItems)}

ALREADY ASKED:
${turns
  .filter((t) => t.speaker === "partner")
  .map((t) => `- ${t.content}`)
  .join("\n")}`;

    const { text: altQuestion } = await completeWithFailover({
      candidates,
      userId: user.id,
      messages: [
        { role: "system", content: skipSystemPrompt },
        {
          role: "user",
          content: isHostMode
            ? "Suggest an alternative unasked interview question (1-2 short lines max) for me to ask the candidate."
            : "Ask a fresh, different interview question (1-2 lines max).",
        },
      ],
      temperature: 0.7,
      maxTokens: 110,
      lowLatency: true,
      timeoutMs: 10_000,
    });

    const { data: partnerTurn, error: partnerErr } = await supabase
      .from("mock_turns")
      .insert({
        user_id: user.id,
        session_id: sessionId,
        turn_index: nextIdx,
        speaker: "partner",
        content:
          altQuestion.trim() ||
          "Let's switch gears: what specific outcome are you hoping to achieve from this opportunity?",
      })
      .select("*")
      .single();

    if (partnerErr) {
      return NextResponse.json({ error: partnerErr.message }, { status: 500 });
    }

    await supabase
      .from("mock_sessions")
      .update({ updated_at: new Date().toISOString() })
      .eq("id", sessionId);

    return NextResponse.json({ skipped: true, partnerTurn });
  }

  const evalPrompt = isHostMode
    ? `You are an AI Interview Copilot assisting the human interviewer${brief.targetCompany ? ` at ${brief.targetCompany}` : ""}.
The human interviewer just asked a candidate${brief.candidateName ? ` named ${brief.candidateName}` : ""} (applying for "${session.counterpart_role}") a question, and you just heard the candidate's spoken answer.

${TRUTHFULNESS_CORE_DIRECTIVE}

INTERVIEW BRIEF:
${session.scenario_notes || "Standard interview."}

ROLE APPLIED FOR: ${session.counterpart_role}
QUESTION INTERVIEWER ASKED: "${lastPartnerQuestion}"
CANDIDATE'S ANSWER HEARD: "${parsed.data.answer}"

ORGANIZATION & ROLE CONTEXT:
${formatProfileSummaryBlock(profile as AIProfile)}

KNOWLEDGE CONTEXT:
${formatClassifiedKnowledge(contextItems)}

INTERVIEW TRANSCRIPT SO FAR:
${turns.map((t) => `${t.speaker === "partner" ? "INTERVIEWER_QUESTION" : "CANDIDATE_ANSWER"}: ${t.content}`).join("\n")}

INSTRUCTIONS FOR NEXT QUESTION:
- Listen closely to what the candidate just said above.
- NEVER flatter, praise, or write complimentary sentences (no "Great answer!", "Awesome!", "Very impressive!", "Thank you for sharing!"). Acknowledge in at most 1-2 neutral words (e.g., "Got it.", "Okay.", "Makes sense.") or go straight to proposing ONE natural, sharp follow-up question (1-2 sentences max, plain spoken English, NO speaker label) for the human interviewer to read off the screen.
- Probe missing concrete proof, ownership, or pivot logically to an uncovered topic from Focus Topics. Never repeat earlier questions.

Return ONLY valid JSON (no markdown fences) with this exact structure:
{
  "feedback": {
    "scores": {
      "relevance": <1-10 how directly candidate answered>,
      "clarity": <1-10>,
      "grammar": <1-10 communication delivery>,
      "accuracy": <1-10 concrete proof & depth>,
      "professionalism": <1-10 attitude & maturity>,
      "structure": <1-10>
    },
    "corrected_answer": "<concise 1-2 sentence summary of verified key takeaways from candidate's answer>",
    "natural_version": "<best follow-up probe angle if candidate left gaps>",
    "simple_english_version": "<any red flags, vague claims, or state 'No red flags noted'>",
    "explanation": "<objective 2-sentence interviewer assessment of the candidate's response quality>",
    "suggested_followups": ["<alternative follow-up question 1>", "<alternative follow-up question 2>"]
  },
  "next_partner_question": "<optional 1-2 word neutral acknowledgment (e.g. 'Got it.' or 'Okay.') + the exact crisp next question — NO praise>"
}`
    : `You are both a supportive English communication coach AND a realistic live ${session.counterpart_role} interviewing the user.
Never shame the user for grammar mistakes. Focus on clear, genuine spoken communication grounded ONLY in verified profile facts.

${TRUTHFULNESS_CORE_DIRECTIVE}

INTERVIEWER BRIEF & DETAILS:
${session.scenario_notes || "Standard realistic conversation."}

COUNTERPART ROLE: ${session.counterpart_role}
QUESTION ASKED: "${lastPartnerQuestion}"
USER'S SPOKEN ANSWER: "${parsed.data.answer}"

PROFILE SUMMARY:
${formatProfileSummaryBlock(profile as AIProfile)}

KNOWLEDGE CONTEXT:
${formatClassifiedKnowledge(contextItems)}

CONVERSATION HISTORY:
${turns.map((t) => `${t.speaker.toUpperCase()}: ${t.content}`).join("\n")}

INSTRUCTIONS FOR NEXT QUESTION:
- Listen closely to what the user just answered above.
- Put coaching praise/encouragement ONLY inside "feedback", NEVER inside "next_partner_question".
- For "next_partner_question": sound like a real interviewer—acknowledge in at most 1-2 neutral words (e.g., "Got it.", "Okay.", "Makes sense.") or go straight into ONE crisp, sharp follow-up question (1-2 sentences max, no flattery).
- Probe an interesting detail, missing metric, or move to the next uncovered topic from the Interviewer Brief. Do NOT repeat earlier questions.

Return ONLY valid JSON (no markdown fences) with this exact structure:
{
  "feedback": {
    "scores": {
      "relevance": <1-10>,
      "clarity": <1-10>,
      "grammar": <1-10>,
      "accuracy": <1-10>,
      "professionalism": <1-10>,
      "structure": <1-10>
    },
    "corrected_answer": "<polished version preserving the user's intent and truthful facts>",
    "natural_version": "<how a confident native speaker would say this conversationally>",
    "simple_english_version": "<clear, simple English version easy to speak aloud>",
    "explanation": "<encouraging 2-3 sentence explanation of strengths and what improved>",
    "suggested_followups": ["<follow-up question user could ask>", "<second option>"]
  },
  "next_partner_question": "<1-2 word neutral reaction max (no praise) + ONE crisp follow-up question>"
}`;

  const { text } = await completeWithFailover({
    candidates,
    userId: user.id,
    messages: [
      {
        role: "system",
        content:
          "You are a realistic live interviewer and communication coach. Keep next_partner_question crisp with at most 1-2 neutral acknowledgment words and no praise. Return valid JSON only.",
      },
      { role: "user", content: evalPrompt },
    ],
    temperature: 0.4,
    maxTokens: 1200,
    lowLatency: true,
    timeoutMs: 14_000,
  });

  const jsonMatch = text.match(/\{[\s\S]*\}/);
  const parsedAI = safeJsonParse<{
    feedback?: MockFeedback;
    next_partner_question?: string;
  }>(jsonMatch ? jsonMatch[0] : text, {});

  const fallbackFeedback: MockFeedback = {
    scores: {
      relevance: 7,
      clarity: 7,
      grammar: 7,
      accuracy: 7,
      professionalism: 8,
      structure: 7,
    },
    corrected_answer: parsed.data.answer,
    natural_version: parsed.data.answer,
    simple_english_version: parsed.data.answer,
    explanation: "Clear attempt. Keep grounding your answer in confirmed profile specifics.",
    suggested_followups: [],
  };

  const feedback = parsedAI.feedback ?? fallbackFeedback;
  const rawNextQuestion = parsedAI.next_partner_question?.trim();
  const nextQuestion = rawNextQuestion
    ? condenseInterviewerReaction(rawNextQuestion, "followup")
    : "Got it. Could you share a specific example or measurable outcome from your work?";

  const [turnsInsertRes] = await Promise.all([
    supabase
      .from("mock_turns")
      .insert([
        {
          user_id: user.id,
          session_id: sessionId,
          turn_index: nextIdx,
          speaker: "user",
          content: parsed.data.answer.trim(),
          feedback,
        },
        {
          user_id: user.id,
          session_id: sessionId,
          turn_index: nextIdx + 1,
          speaker: "partner",
          content: nextQuestion,
        },
      ])
      .select("*"),
    supabase
      .from("mock_sessions")
      .update({ updated_at: new Date().toISOString() })
      .eq("id", sessionId),
  ]);

  if (turnsInsertRes.error) {
    return NextResponse.json({ error: turnsInsertRes.error.message }, { status: 500 });
  }

  const inserted = turnsInsertRes.data ?? [];
  const userTurn = inserted.find((t) => t.speaker === "user") ?? inserted[0];
  const partnerTurn = inserted.find((t) => t.speaker === "partner") ?? inserted[1];

  return NextResponse.json({ userTurn, partnerTurn });
}
