import { z } from "zod";
import { selectFastDraftModel } from "@/lib/ai/auto-setup";
import { streamWithFailover } from "@/lib/ai/failover";
import {
  formatClassifiedKnowledge,
  TRUTHFULNESS_CORE_DIRECTIVE,
} from "@/lib/knowledge/retriever";
import {
  buildCompactLiveProfileBlock,
  getCachedAICredentialCandidates,
  getCachedMockSession,
  getCachedProfile,
  retrieveFastLiveKnowledge,
} from "@/lib/live/context-cache";
import {
  analyzeBriefInstructions,
  buildAdaptivePlaybookDirective,
  buildGreetingToIntroReply,
  ENGLISH_LEVEL_OPTIONS,
  INTERVIEW_PHASES,
  isSimpleGreetingReply,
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
  previousQuestions: z.array(z.string().max(500)).max(24).optional().default([]),
  likedQuestions: z.array(z.string().max(400)).max(8).optional().default([]),
  skippedQuestions: z.array(z.string().max(400)).max(8).optional().default([]),
  hasAskedInterviewQuestion: z.boolean().optional().default(true),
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
    likedQuestions,
    skippedQuestions,
    hasAskedInterviewQuestion,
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
  let candidates;
  try {
    [session, candidates] = await Promise.all([
      getCachedMockSession(supabase, user.id, sessionId),
      getCachedAICredentialCandidates(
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
  const isHostMode = brief.interviewMode === "host_interviewer";
  const isOpeningGreetingTurn =
    isHostMode && !hasAskedInterviewQuestion && isSimpleGreetingReply(utterance);

  const [profile, retrievedFacts] = await Promise.all([
    getCachedProfile(supabase, user.id, session.profile_id),
    isInstantDraft || isOpeningGreetingTurn
      ? Promise.resolve([])
      : retrieveFastLiveKnowledge(
          supabase,
          user.id,
          session.profile_id,
          `${session.counterpart_role} ${brief.roleDescription} ${brief.focusTopics} Interviewer Playbook ${utterance}`,
          6
        ),
  ]);

  if (!profile) {
    return new Response(JSON.stringify({ error: "AI Profile not found." }), {
      status: 404,
    });
  }

  const contextRetrievalMs = Date.now() - contextStartMs;
  const primaryCred = candidates[0];
  const useFastModel = isInstantDraft || brief.interviewMode === "host_interviewer";
  const targetModel = useFastModel
    ? selectFastDraftModel(primaryCred.provider, primaryCred.model, primaryCred.baseUrl)
    : primaryCred.model;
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

  const playbookFact = retrievedFacts.find((f) =>
    f.title.toLowerCase().includes("interviewer playbook")
  );
  const orgFacts = retrievedFacts.filter(
    (f) => !f.title.toLowerCase().includes("interviewer playbook")
  );

  const briefAnalysis = analyzeBriefInstructions(brief.extraNotes, previousQuestions);

  const adaptivePlaybookBlock = buildAdaptivePlaybookDirective({
    playbookText: playbookFact?.content,
    likedQuestions,
    skippedQuestions,
  });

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
      ? `ALREADY ASKED (DO NOT REPEAT NEWLY ASKED QUESTIONS):\n${previousQuestions.map((q) => `- ${q}`).join("\n")}`
      : "";

  const isOpeningGreetingTurnNow = isOpeningGreetingTurn;

  const conversationRules = `REAL HUMAN CORPORATE INTERVIEWER RULES:
- English Level: ${engMeta.label} — ${engMeta.promptHint}
- STRICT CONCISE LENGTH: Output ONLY 1–2 short, natural lines (~12–30 words max, fitting 1–3 visual lines max) so the interviewer can speak it naturally without reading a paragraph. Use 2–3 lines ONLY if a real scenario question truly needs brief setup.
- Sound like a sharp real-world interviewer at a leading company: NEVER flatter or praise answers ("Great job!", "Awesome answer!", "Very impressive!", "I love how..."). Start directly with the follow-up or 1–2 neutral words max ("Got it.", "Okay.", "Makes sense.", "Right."${hinglishEnabled ? ' / "Theek hai."' : ""}).
${hinglishEnabled ? "- HINGLISH SUPPORT: If the speaker used Hindi or Hinglish, reply/ask naturally in clear Hinglish (everyday simple English mixed smoothly with Hindi)." : "- Reply in English only."}
- SEMANTIC INTENT CLASSIFICATION (CRITICAL — DO NOT RELY ON KEYWORDS, UNDERSTAND THE MEANING):
  1) REPEAT / CLARIFY REQUEST: If the candidate is indicating in ANY phrasing (English, Hindi, or Hinglish — e.g. didn't understand, couldn't hear, network cut out, asking to say it again, asking what you mean) that they need the CURRENT QUESTION repeated or explained simpler:
     - DO NOT move to a new topic or new question!
     - Restate or gently simplify THE EXACT SAME QUESTION in 1–2 crystal-clear short lines.
     - End with "Status: Repeat" and "Note: Candidate asked to repeat/clarify — same question kept."
  2) GREETING REPLY BEFORE Q1: If no real interview question has been asked yet (candidate just replied to greeting or asked "how are you"):
     - If they asked "how are you" / "how about you", briefly answer first ("I'm doing great, thanks for asking!") and ALWAYS ask Question #1 for their PERSONAL INTRODUCTION (background, college or current work, and why this role) — NEVER jump straight into technical or role-specific questions first.
     - End with "Status: Greeting".
  3) CANDIDATE QUESTION BACK TO COMPANY: If candidate asks YOU/the company a question (about the role, ${brief.targetCompany || profile.organization_name || "the company"}, hours, pay/stipend, culture, OR Candidate Q&A stage):
     - Answer concisely and truthfully using ONLY confirmed facts (say clearly if team confirmation is needed; never fabricate pay/benefits), then invite further questions or transition cleanly.
     - End with "Status: Candidate Question".
  4) GOOD ANSWER -> FUNNEL DEEPER (STAR PROBE): Pick one concrete detail they just mentioned and drill deeper (Why / How / Your exact ownership / Result / Edge case) OR advance logically if topic is well covered. End with "Status: Appreciated".
  5) INACCURATE CLAIM: Gently clarify in 1 short sentence using verified facts, then ask the next crisp question. End with "Status: Corrected".
  6) OTHERWISE: Ask 1 crisp, natural follow-up. End with "Status: Follow-up".`;

  const systemPrompt = isHostMode
    ? isInstantDraft
      ? [
          `Real-Time AI Interview Copilot assisting interviewer${brief.targetCompany ? ` at ${brief.targetCompany}` : ""} for role "${session.counterpart_role}".`,
          `STAGE A PREVIEW (${activePhase.label}): First check if the speaker is asking to repeat/clarify the current question (keep exact same question!) or returning a greeting (output Q1 intro!). Otherwise output 1 short sentence (max 25 words, ${engMeta.label}) probing what they are saying right now or transitioning to the next priority brief question. NEVER praise or write 4+ lines. No Status/Note lines.`,
          briefAnalysis.remainingQuestions[0]
            ? `NEXT PRIORITY BRIEF QUESTION: "${briefAnalysis.remainingQuestions[0]}"`
            : "",
          `CURRENT QUESTION ON SCREEN: "${currentQuestion || "Opening greeting"}"`,
          `ORG CONTEXT:\n${buildCompactLiveProfileBlock(profile)}`,
        ]
          .filter(Boolean)
          .join("\n\n")
      : [
          `You are a Real-Time AI Interview Copilot helping a real interviewer${
            brief.targetCompany ? ` at ${brief.targetCompany}` : ""
          } run a realistic corporate interview.`,
          `MANDATORY APPLIED ROLE (HIGHEST PRIORITY):
- Candidate is strictly interviewing for: "${session.counterpart_role}".
${brief.roleDescription ? `- Role Description & Expectations: ${brief.roleDescription}` : ""}
${brief.personalFocus ? `- Personal & Mindset Background to Explore Early: ${brief.personalFocus}` : ""}
${brief.focusTopics ? `- Must-Cover Topics / Skills: ${brief.focusTopics}` : ""}
${brief.candidateName ? `- Candidate Name: ${brief.candidateName}` : ""}`,
          briefAnalysis.promptBlock,
          `INTERVIEW PHASE & TIMING:
- Phase: ${activePhase.label} — ${activePhase.guidance}
${!hasAskedInterviewQuestion ? "- MANDATORY STEP 1 INTRO RULE: Opening Question #1 MUST be Personal Introduction (never skip straight to technical/role questions). Answer 'how are you' briefly first if the candidate asked it." : ""}
${isOpeningGreetingTurnNow ? "- NOTE: Candidate just returned your opening greeting. Transition smoothly into Opening Interview Question #1 (covering introduction + personal/mindset background)." : ""}
${remainingMinutes !== undefined ? `- Remaining Time: ~${Math.max(1, Math.round(remainingMinutes))} mins (of ${brief.durationMinutes} mins total).` : ""}`,
          adaptivePlaybookBlock,
          TRUTHFULNESS_CORE_DIRECTIVE,
          conversationRules,
          mode === "easy_english"
            ? `STAGE B — EASY ENGLISH REWRITE:
- Keep 0–2 neutral words max (no praise) and simplify the current question into VERY SIMPLE, short everyday words (1–2 lines max).
- End with trailing lines:
Status: <Appreciated | Corrected | Candidate Question | Repeat | Greeting | Follow-up>
Note: <1-line summary>`
            : `STAGE B — STREAM CONCISE INTERVIEWER LINE:
- Output ONLY the exact crisp words (1–2 short sentences max, 1–3 visual lines) the interviewer says next. NO speaker prefix.
- End with trailing lines:
Status: <Appreciated | Corrected | Candidate Question | Repeat | Greeting | Follow-up>
Note: <1-line concise interviewer signal>
${mode === "regenerate" ? "- Pick a completely fresh, sharper follow-up angle compared to your previous suggestion." : ""}`,
          `ORGANIZATION CONTEXT:\n${buildCompactLiveProfileBlock(profile)}`,
          orgFacts.length > 0
            ? `VERIFIED KNOWLEDGE FACTS:\n${formatClassifiedKnowledge(orgFacts)}`
            : "",
          ...(mode === "easy_english" ? [] : [alreadyAskedBlock]),
        ]
          .filter(Boolean)
          .join("\n\n")
    : [
        `You are acting as a real, grounded ${session.counterpart_role} interviewing the user.`,
        conversationRules,
        isInstantDraft
          ? `Output ONLY a crisp 1-sentence follow-up question in ${engMeta.label} (no praise, no Status/Note).`
          : mode === "easy_english"
            ? `Simplify into VERY SIMPLE everyday English (1-2 lines max). End with Status: and Note: lines.`
            : `Acknowledge in 1-2 neutral words max + ONE crisp follow-up question (1-2 lines max). End with Status: and Note: lines.`,
        `PROFILE:\n${buildCompactLiveProfileBlock(profile)}`,
        `BRIEF:\n${session.scenario_notes || "Standard practice."}`,
        ...(isInstantDraft || mode === "easy_english" ? [] : [alreadyAskedBlock]),
      ]
        .filter(Boolean)
        .join("\n\n");

  const userPrompt =
    mode === "easy_english"
      ? `CURRENT SPOKEN TEXT ON SCREEN:\n"${currentQuestion || utterance.trim()}"\n\nRewrite into 1-2 very short, simple, everyday English sentences:`
      : isHostMode
        ? `CURRENT QUESTION ASKED:\n"${currentQuestion || "Opening greeting"}"\n\nRECENT EXCHANGES:\n${recentText}\n\n${
            isPartial ? "CANDIDATE CURRENTLY SPEAKING:" : "CANDIDATE JUST SAID:"
          }\n"${utterance.trim()}"\n\n${
            isInstantDraft
              ? `Stream fast short preview for ${session.counterpart_role}:`
              : `Stream the crisp interviewer line (or repeat clarification if requested) now:`
          }`
        : `QUESTION ASKED:\n"${currentQuestion}"\n\nRECENT EXCHANGES:\n${recentText}\n\nUSER ANSWER:\n"${utterance.trim()}"\n\nStream the next concise follow-up question:`;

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
        providerUsed: primaryCred.provider,
        contextRetrievalMs,
        phaseId: activePhase.id,
        isPartial,
      });

      let fullText = "";
      let firstTokenMs: number | null = null;
      let retryCount = 0;
      let activeProvider = primaryCred.provider;

      try {
        // Ultra-fast <20ms deterministic Greeting -> Personal Intro Q1 path (no external LLM delay)
        if (isOpeningGreetingTurnNow && mode === "next_question") {
          const introReply = buildGreetingToIntroReply({
            utterance,
            role: session.counterpart_role,
            company: brief.targetCompany,
            candidateName: brief.candidateName,
            englishLevel: effectiveEnglish,
            allowHinglish: hinglishEnabled,
          });
          firstTokenMs = Math.max(1, Date.now() - requestStartMs);
          sendEvent("telemetry", {
            stage,
            providerUsed: "instant-flow",
            aiTtftMs: firstTokenMs,
            contextRetrievalMs,
            retryCount: 0,
          });
          sendEvent("delta", { text: introReply });

          const baseTurnTimestamp = new Date().toISOString();
          const greetingUserTurn =
            !isPartial && stage === "finalize"
              ? {
                  id: crypto.randomUUID(),
                  session_id: sessionId,
                  turn_index: recentExchanges.length,
                  speaker: "user" as const,
                  content: utterance.trim(),
                  feedback: null,
                  promoted_to_knowledge: false,
                  created_at: baseTurnTimestamp,
                }
              : null;
          const introPartnerTurn =
            !isPartial && stage === "finalize"
              ? {
                  id: crypto.randomUUID(),
                  session_id: sessionId,
                  turn_index: recentExchanges.length + 1,
                  speaker: "partner" as const,
                  content: introReply,
                  feedback: null,
                  promoted_to_knowledge: false,
                  created_at: baseTurnTimestamp,
                }
              : null;

          const fastTotalMs = Date.now() - requestStartMs;
          sendEvent("done", {
            stage,
            nextQuestion: introReply,
            reactionStatus: "greeting",
            assessmentNote: "Answered greeting cleanly and started with Personal Introduction (Q1).",
            repeatLocked: false,
            userTurn: greetingUserTurn,
            partnerTurn: introPartnerTurn,
            providerUsed: "instant-flow",
            aiTtftMs: firstTokenMs,
            endToEndMs: fastTotalMs,
            contextRetrievalMs,
            retryCount: 0,
          });

          if (!isPartial && stage === "finalize" && greetingUserTurn && introPartnerTurn) {
            const { count } = await supabase
              .from("mock_turns")
              .select("id", { count: "exact", head: true })
              .eq("session_id", sessionId)
              .eq("user_id", user.id);
            const baseIdx = count ?? 0;
            await Promise.all([
              supabase.from("mock_turns").insert([
                {
                  id: greetingUserTurn.id,
                  user_id: user.id,
                  session_id: sessionId,
                  turn_index: baseIdx,
                  speaker: "user",
                  content: greetingUserTurn.content,
                  feedback: null,
                },
                {
                  id: introPartnerTurn.id,
                  user_id: user.id,
                  session_id: sessionId,
                  turn_index: baseIdx + 1,
                  speaker: "partner",
                  content: introPartnerTurn.content,
                },
              ]),
              supabase
                .from("mock_sessions")
                .update({ updated_at: new Date().toISOString() })
                .eq("id", sessionId),
            ]);
          }
          return;
        }

        for await (const chunk of streamWithFailover({
          candidates,
          userId: user.id,
          messages: [
            { role: "system", content: systemPrompt },
            { role: "user", content: userPrompt },
          ],
          temperature: isInstantDraft ? 0.2 : 0.35,
          maxTokens: isInstantDraft ? 45 : isHostMode ? 95 : 130,
          lowLatency: true,
          timeoutMs: isInstantDraft ? 3500 : 6500,
          isFastDraft: isInstantDraft || isHostMode,
          signal: request.signal,
          onFailover: (info) => {
            activeProvider = info.toProvider as AIProviderId;
            sendEvent("failover", info);
          },
          onRetry: (info) => {
            retryCount = info.attempt;
            sendEvent("retry", info);
          },
        })) {
          if (chunk.credentialUsed) {
            activeProvider = chunk.credentialUsed.provider;
          }
          if (chunk.type === "delta" && chunk.text) {
            if (firstTokenMs === null) {
              firstTokenMs = Date.now() - requestStartMs;
              sendEvent("telemetry", {
                stage,
                providerUsed: activeProvider,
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

        const isRepeatLock = reactionStatus === "repeat";
        const isGreetingTransition =
          reactionStatus === "greeting" || isOpeningGreetingTurnNow;

        const baseTurnTimestamp = new Date().toISOString();
        // Repeat requests keep exact Q# without logging a duplicate turn;
        // Greeting transitions still log what the candidate said (unscored) alongside Q1.
        const shouldPersistUserAnswer =
          !isPartial &&
          stage === "finalize" &&
          mode === "next_question" &&
          !isRepeatLock;

        const optimisticUserTurn = shouldPersistUserAnswer
          ? {
              id: crypto.randomUUID(),
              session_id: sessionId,
              turn_index: recentExchanges.length,
              speaker: "user" as const,
              content: utterance.trim(),
              feedback:
                !isGreetingTransition && assessmentNote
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
          !isPartial && stage === "finalize" && nextQuestion && !isRepeatLock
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

        sendEvent("done", {
          stage,
          nextQuestion,
          reactionStatus: isRepeatLock
            ? "repeat"
            : isGreetingTransition
              ? "greeting"
              : reactionStatus,
          assessmentNote,
          repeatLocked: isRepeatLock,
          userTurn: optimisticUserTurn,
          partnerTurn: optimisticPartnerTurn,
          providerUsed: activeProvider,
          aiTtftMs: firstTokenMs ?? totalMs,
          endToEndMs: totalMs,
          contextRetrievalMs,
          retryCount,
        });

        if (!isPartial && stage === "finalize" && nextQuestion && !isRepeatLock) {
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
