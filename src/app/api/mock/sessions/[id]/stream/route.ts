import { z } from "zod";
import { selectFastDraftModel } from "@/lib/ai/auto-setup";
import { getAIAdapter } from "@/lib/ai/registry";
import {
  formatClassifiedKnowledge,
  TRUTHFULNESS_CORE_DIRECTIVE,
} from "@/lib/knowledge/retriever";
import {
  buildCompactLiveProfileBlock,
  getCachedAICredential,
  getCachedMockSession,
  getCachedProfile,
  retrieveFastLiveKnowledge,
} from "@/lib/live/context-cache";
import {
  ENGLISH_LEVEL_OPTIONS,
  INTERVIEW_PHASES,
  parseInterviewerBrief,
  parseLiveInterviewerOutput,
} from "@/lib/mock/interviewer";
import { checkRateLimit } from "@/lib/security/rate-limit";
import { getAuthenticatedContext } from "@/lib/supabase/server";
import type { AIProviderId } from "@/types/domain";

const streamMockSchema = z.object({
  utterance: z.string().min(1).max(6000),
  stage: z.enum(["instant_draft", "finalize"]).default("finalize"),
  isPartial: z.boolean().default(false),
  currentQuestion: z.string().max(1500).optional().default(""),
  previousQuestions: z.array(z.string().max(500)).max(10).optional().default([]),
  recentExchanges: z
    .array(
      z.object({
        speaker: z.string(),
        content: z.string(),
      })
    )
    .max(8)
    .optional()
    .default([]),
  mode: z.enum(["next_question", "regenerate", "easy_english"]).default("next_question"),
  englishLevel: z.enum(["easy", "natural", "executive"]).optional(),
  phaseId: z
    .enum(["intro", "role_deep_dive", "behavioral_hr", "candidate_qa"])
    .optional(),
  remainingMinutes: z.number().min(0).max(120).optional(),
  allowHinglish: z.boolean().optional(),
  provider: z
    .enum(["openai", "gemini", "anthropic", "nvidia", "openai_compatible"])
    .optional(),
  model: z.string().max(120).optional(),
});

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const requestStartMs = Date.now();
  const { id: sessionId } = await context.params;
  const { supabase, user, configured } = await getAuthenticatedContext();

  if (!configured || !supabase) {
    return new Response(JSON.stringify({ error: "Supabase not configured." }), {
      status: 503,
    });
  }
  if (!user) {
    return new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401 });
  }

  const limit = checkRateLimit(`mock-stream:${user.id}`, 100, 60_000);
  if (!limit.allowed) {
    return new Response(
      JSON.stringify({
        error: `Rate limit reached. Retry in ${limit.retryAfterSec}s.`,
      }),
      { status: 429 }
    );
  }

  const body = await request.json().catch(() => null);
  const parsed = streamMockSchema.safeParse(body);
  if (!parsed.success) {
    return new Response(JSON.stringify({ error: "Invalid stream payload." }), {
      status: 400,
    });
  }

  const {
    utterance,
    stage,
    isPartial,
    currentQuestion,
    previousQuestions,
    recentExchanges,
    mode,
    englishLevel: requestedEnglishLevel,
    phaseId,
    remainingMinutes,
    allowHinglish: requestedHinglish,
    provider,
    model,
  } = parsed.data;

  const isInstantDraft = stage === "instant_draft";
  const contextStartMs = Date.now();

  let session;
  let credential;
  try {
    // Run session cache lookup and credential resolution concurrently
    [session, credential] = await Promise.all([
      getCachedMockSession(supabase, user.id, sessionId),
      getCachedAICredential(
        supabase,
        user.id,
        provider as AIProviderId | undefined,
        model
      ),
    ]);
  } catch (err) {
    return new Response(
      JSON.stringify({
        error:
          err instanceof Error
            ? err.message
            : "No active AI API key configured.",
      }),
      { status: 400 }
    );
  }

  if (!session) {
    return new Response(JSON.stringify({ error: "Interview session not found." }), {
      status: 404,
    });
  }

  const brief = parseInterviewerBrief(session.scenario_notes || "");

  const [profile, retrievedFacts] = await Promise.all([
    getCachedProfile(supabase, user.id, session.profile_id),
    retrieveFastLiveKnowledge(
      supabase,
      user.id,
      session.profile_id,
      `${session.counterpart_role} ${brief.roleDescription} ${brief.focusTopics} ${utterance}`,
      isInstantDraft ? 2 : 4
    ),
  ]);

  if (!profile) {
    return new Response(JSON.stringify({ error: "AI Profile not found." }), {
      status: 404,
    });
  }

  const contextRetrievalMs = Date.now() - contextStartMs;
  const targetModel = isInstantDraft
    ? selectFastDraftModel(credential.provider, credential.model, credential.baseUrl)
    : credential.model;

  const isHostMode = brief.interviewMode === "host_interviewer";
  const effectiveEnglish =
    mode === "easy_english"
      ? "easy"
      : requestedEnglishLevel || brief.englishLevel || "easy";
  const engMeta =
    ENGLISH_LEVEL_OPTIONS.find((e) => e.id === effectiveEnglish) ??
    ENGLISH_LEVEL_OPTIONS[0];
  const hinglishEnabled = requestedHinglish ?? brief.allowHinglish;

  const activePhase =
    INTERVIEW_PHASES.find((p) => p.id === phaseId) ?? INTERVIEW_PHASES[1];

  const recentText =
    recentExchanges.length > 0
      ? recentExchanges
          .slice(-4)
          .map(
            (t) =>
              `${t.speaker === "partner" ? (isHostMode ? "Interviewer" : "Partner") : isHostMode ? "Candidate" : "User"}: ${t.content}`
          )
          .join("\n")
      : "Just started.";

  const alreadyAskedBlock =
    previousQuestions.length > 0
      ? `ALREADY ASKED (DO NOT REPEAT):\n${previousQuestions.map((q) => `- ${q}`).join("\n")}`
      : "";

  const conversationRules = `REAL HUMAN CONVERSATION RULES:
- English Level: ${engMeta.label} — ${engMeta.promptHint}
- Sound like a real human interviewer on a live call: NEVER flatter, praise, or write complimentary sentences about answers (STRICTLY FORBIDDEN: "That's great!", "Awesome answer!", "Very impressive!", "I love how...", "Great job...", "Thank you for sharing that.").
- Reply to the answer in ONLY 1-2 neutral words max (e.g. "Got it.", "Okay.", "Makes sense.", "Fair enough.", "Right.", "Understood."${hinglishEnabled ? ' or "Theek hai.", "Samajh gaya."' : ""})—or go straight into the next question—without summarizing or praising what they said.
- Keep questions short and easy to speak aloud; use a medium-depth scenario question ONLY for crucial role/conflict checks.
${hinglishEnabled ? "- HINGLISH SUPPORT: If the speaker used Hindi or Hinglish, answer/ask in friendly, clear Hinglish (simple everyday English mixed naturally with Hindi) without making mistakes on company facts." : "- Reply in English only."}
- Classify the response silently at the end using Status:
  1) If candidate asked YOU/the company a question (about the role, ${brief.targetCompany || profile.organization_name || "the company"}, hours, work, expectations, OR we are in Candidate Q&A): answer their question concisely and transparently using ONLY verified organization/brief facts (state clearly if confirmation from the team is needed; NEVER invent pay/stipends/facts), then ask your next question if appropriate. End with "Status: Candidate Question".
  2) If they gave a GOOD/SOLID answer: acknowledge with ONLY 1-2 neutral words (like "Got it." or "Makes sense." — NO praise sentences) and immediately ask the next question. End with "Status: Appreciated".
  3) If they gave an INACCURATE or off-track answer: clarify/correct the point in 1 brief neutral sentence using verified facts, then ask the next question. End with "Status: Corrected".
  4) Otherwise: acknowledge in 1-2 words max (like "Okay." or "Right.") or go straight to the next question. End with "Status: Follow-up".`;

  const systemPrompt = isHostMode
    ? isInstantDraft
      ? [
          `Real-Time AI Interview Copilot assisting the interviewer${brief.targetCompany ? ` at ${brief.targetCompany}` : ""} for role "${session.counterpart_role}". Never invent company facts.`,
          `STAGE A PREVIEW (${activePhase.label}): Output ONLY a 1-2 word neutral acknowledgment max (e.g. "Got it." or "Okay.") + 1 short tentative next question (${engMeta.label}). NEVER praise or compliment.${hinglishEnabled ? " Match Hinglish if candidate spoke Hindi/Hinglish." : ""} No Status/Note lines yet.`,
          `ORG CONTEXT:\n${buildCompactLiveProfileBlock(profile)}`,
          retrievedFacts.length > 0
            ? `FACTS:\n${formatClassifiedKnowledge(retrievedFacts)}`
            : "",
        ]
          .filter(Boolean)
          .join("\n\n")
      : [
          `You are a Real-Time AI Interview Copilot assisting the interviewer${
            brief.targetCompany ? ` at ${brief.targetCompany}` : ""
          }.`,
          `MANDATORY APPLIED ROLE (HIGHEST PRIORITY):
- You are strictly interviewing this candidate for the role of: "${session.counterpart_role}".
- Research & generate questions strictly tailored to "${session.counterpart_role}"—whether technical, marketing, design, operations, management, or any custom role. NEVER default to an unrelated role!
${brief.roleDescription ? `- Role Description & Expectations: ${brief.roleDescription}` : ""}
${brief.personalFocus ? `- Personal & Mindset Background to Explore (college, work habits, mindset): ${brief.personalFocus}` : ""}
${brief.focusTopics ? `- Must-Cover Topics / Skills: ${brief.focusTopics}` : ""}
${brief.candidateName ? `- Candidate Name: ${brief.candidateName}` : ""}`,
          `CURRENT INTERVIEW PHASE & PACING:
- Phase: ${activePhase.label} — ${activePhase.guidance}
${remainingMinutes !== undefined ? `- Remaining Time: ~${Math.max(1, Math.round(remainingMinutes))} mins (out of ${brief.durationMinutes} mins total). Pace questions cleanly so this stage wraps within time.` : ""}`,
          TRUTHFULNESS_CORE_DIRECTIVE,
          conversationRules,
          mode === "easy_english"
            ? `STAGE B — EASY ENGLISH REWRITE:
- Keep any reaction to 1-2 neutral words max (e.g. "Got it.") and simplify the question into VERY SIMPLE, short everyday words so it is effortless to read and speak. No praise sentences.
- End with trailing lines:
Status: <Appreciated | Corrected | Candidate Question | Follow-up>
Note: <1-line summary>`
            : `STAGE B — STREAM SPOKEN RESPONSE + NEXT QUESTION:
- Stream ONLY the exact spoken words the interviewer should say next: 1-2 neutral words max (e.g. "Got it.", "Okay.", "Makes sense." — NEVER flatter or praise) + ONE crisp follow-up question aligned with ${activePhase.label} and "${session.counterpart_role}" (unless briefly clarifying a factual mistake or answering a candidate question). NO speaker prefix.
- End with trailing lines:
Status: <Appreciated | Corrected | Candidate Question | Follow-up>
Note: <concise 1-sentence assessment of candidate's answer or question>
${mode === "regenerate" ? "- Pick a fresh question angle different from your previous one." : ""}`,
          `HIRING ORGANIZATION CONTEXT (for answering candidate questions & org alignment):\n${buildCompactLiveProfileBlock(profile)}`,
          retrievedFacts.length > 0
            ? `VERIFIED KNOWLEDGE FACTS:\n${formatClassifiedKnowledge(retrievedFacts)}`
            : "",
          ...(mode === "easy_english" ? [] : [alreadyAskedBlock]),
        ]
          .filter(Boolean)
          .join("\n\n")
    : [
        `You are acting as a real, grounded ${session.counterpart_role} having a natural interview conversation.`,
        conversationRules,
        isInstantDraft
          ? `Output ONLY a 1-2 word neutral acknowledgment ("Got it." / "Okay.") + tentative follow-up question in ${engMeta.label}. NEVER praise.`
          : mode === "easy_english"
            ? `Keep any reaction to 1-2 words max (no praise) and simplify the question into VERY SIMPLE everyday English. End with Status: and Note: lines.`
            : `Acknowledge in ONLY 1-2 neutral words max (like "Got it.", "Okay.", "Makes sense." — NEVER praise or compliment) + ONE crisp next follow-up question (unless briefly clarifying an inaccuracy). End with Status: and Note: lines.`,
        `PROFILE:\n${buildCompactLiveProfileBlock(profile)}`,
        `BRIEF:\n${session.scenario_notes || "Standard practice."}`,
        ...(isInstantDraft || mode === "easy_english" ? [] : [alreadyAskedBlock]),
      ]
        .filter(Boolean)
        .join("\n\n");

  const userPrompt =
    mode === "easy_english"
      ? `CURRENT SPOKEN TEXT ON SCREEN:\n"${currentQuestion || utterance.trim()}"\n\nRewrite into very simple, short, everyday English:`
      : isHostMode
        ? `CURRENT QUESTION ASKED:\n"${currentQuestion || "Opening question"}"\n\nRECENT EXCHANGES:\n${recentText}\n\n${
            isPartial ? "CANDIDATE CURRENTLY SPEAKING:" : "CANDIDATE JUST SAID:"
          }\n"${utterance.trim()}"\n\n${
            isInstantDraft
              ? `Stream fast tentative next question for ${session.counterpart_role}:`
              : `Stream the interviewer's natural response + next ${activePhase.label} question now:`
          }`
        : `QUESTION ASKED:\n"${currentQuestion}"\n\nRECENT EXCHANGES:\n${recentText}\n\nUSER ANSWER:\n"${utterance.trim()}"\n\nStream the next follow-up question:`;

  const adapter = getAIAdapter(credential.provider);
  const encoder = new TextEncoder();

  const stream = new ReadableStream({
    async start(controller) {
      const sendEvent = (event: string, data: unknown) => {
        try {
          controller.enqueue(
            encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)
          );
        } catch {
          // Stream closed
        }
      };

      sendEvent("meta", {
        stage,
        modelUsed: targetModel,
        contextRetrievalMs,
        phaseId: activePhase.id,
        isPartial,
      });

      let fullText = "";
      let firstTokenMs: number | null = null;
      let retryCount = 0;

      try {
        for await (const chunk of adapter.streamChat({
          apiKey: credential.apiKey,
          model: targetModel,
          baseUrl: credential.baseUrl,
          messages: [
            { role: "system", content: systemPrompt },
            { role: "user", content: userPrompt },
          ],
          temperature: isInstantDraft ? 0.2 : 0.4,
          maxTokens: isInstantDraft ? 55 : 175,
          lowLatency: true,
          timeoutMs: isInstantDraft ? 6500 : 10_000,
          maxRetries: isInstantDraft ? 0 : 1,
          signal: request.signal,
          onRetry: (info) => {
            retryCount = info.attempt;
            sendEvent("retry", info);
          },
        })) {
          if (chunk.type === "delta" && chunk.text) {
            if (firstTokenMs === null) {
              firstTokenMs = Date.now() - requestStartMs;
              sendEvent("telemetry", {
                stage,
                aiTtftMs: firstTokenMs,
                contextRetrievalMs,
                retryCount,
              });
            }
            fullText += chunk.text;
            sendEvent("delta", { text: chunk.text });
          } else if (chunk.type === "done" && chunk.retryCount !== undefined) {
            retryCount = chunk.retryCount;
          }
        }

        const totalMs = Date.now() - requestStartMs;
        const {
          spokenResponse: nextQuestion,
          reactionStatus,
          assessmentNote,
        } = parseLiveInterviewerOutput(fullText);

        const baseTurnTimestamp = new Date().toISOString();
        const optimisticUserTurn =
          !isPartial && stage === "finalize" && mode === "next_question"
            ? {
                id: crypto.randomUUID(),
                session_id: sessionId,
                turn_index: recentExchanges.length,
                speaker: "user" as const,
                content: utterance.trim(),
                feedback: assessmentNote
                  ? {
                      scores: {
                        relevance: 8,
                        clarity: 8,
                        grammar: 8,
                        accuracy: 8,
                        professionalism: 8,
                        structure: 8,
                      },
                      corrected_answer: utterance.trim(),
                      natural_version: nextQuestion,
                      simple_english_version: assessmentNote,
                      explanation: assessmentNote,
                      suggested_followups: [],
                    }
                  : null,
                promoted_to_knowledge: false,
                created_at: baseTurnTimestamp,
              }
            : null;

        const optimisticPartnerTurn =
          !isPartial && stage === "finalize" && nextQuestion
            ? {
                id: crypto.randomUUID(),
                session_id: sessionId,
                turn_index: recentExchanges.length + (optimisticUserTurn ? 1 : 0),
                speaker: "partner" as const,
                content: nextQuestion,
                feedback: null,
                promoted_to_knowledge: false,
                created_at: baseTurnTimestamp,
              }
            : null;

        // Flush `done` IMMEDIATELY to UI before awaiting DB persistence so turn latency drops by ~100-250ms
        sendEvent("done", {
          stage,
          nextQuestion,
          reactionStatus,
          assessmentNote,
          userTurn: optimisticUserTurn,
          partnerTurn: optimisticPartnerTurn,
          aiTtftMs: firstTokenMs ?? totalMs,
          endToEndMs: totalMs,
          contextRetrievalMs,
          retryCount,
        });

        // Persist finalized turns after flushing `done` to the browser
        if (!isPartial && stage === "finalize" && nextQuestion) {
          const { count } = await supabase
            .from("mock_turns")
            .select("id", { count: "exact", head: true })
            .eq("session_id", sessionId)
            .eq("user_id", user.id);

          const baseIdx = count ?? 0;
          const rowsToInsert = [];

          if (optimisticUserTurn) {
            rowsToInsert.push({
              id: optimisticUserTurn.id,
              user_id: user.id,
              session_id: sessionId,
              turn_index: baseIdx,
              speaker: "user",
              content: optimisticUserTurn.content,
              feedback: optimisticUserTurn.feedback,
            });
          }

          if (optimisticPartnerTurn) {
            rowsToInsert.push({
              id: optimisticPartnerTurn.id,
              user_id: user.id,
              session_id: sessionId,
              turn_index: baseIdx + (optimisticUserTurn ? 1 : 0),
              speaker: "partner",
              content: optimisticPartnerTurn.content,
            });
          }

          await Promise.all([
            rowsToInsert.length > 0
              ? supabase.from("mock_turns").insert(rowsToInsert)
              : Promise.resolve(),
            supabase
              .from("mock_sessions")
              .update({ updated_at: new Date().toISOString() })
              .eq("id", sessionId),
          ]);
        }
      } catch (err) {
        if (request.signal.aborted) {
          sendEvent("aborted", { reason: "Superseded by newer spoken input" });
        } else {
          sendEvent("error", {
            error:
              err instanceof Error
                ? err.message
                : "Failed to stream next interview question.",
            retryCount,
          });
        }
      } finally {
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
    },
  });
}
