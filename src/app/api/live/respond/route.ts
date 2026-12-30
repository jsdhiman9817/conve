import { z } from "zod";
import { selectFastDraftModel } from "@/lib/ai/auto-setup";
import { streamWithFailover } from "@/lib/ai/failover";
import {
  buildCommunicationStyleRules,
  formatClassifiedKnowledge,
  TRUTHFULNESS_CORE_DIRECTIVE,
} from "@/lib/knowledge/retriever";
import {
  buildCompactLiveProfileBlock,
  getCachedAICredentialCandidates,
  getCachedProfile,
  matchPrewarmedLiveResponse,
  retrieveFastLiveKnowledge,
} from "@/lib/live/context-cache";
import { formatMemoryForPrompt } from "@/lib/live/memory";
import { checkRateLimit } from "@/lib/security/rate-limit";
import { getAuthenticatedContext } from "@/lib/supabase/server";
import type { AIProviderId, SessionMemoryState } from "@/types/domain";

const liveRespondSchema = z.object({
  sessionId: z.string().uuid().nullable().optional(),
  profileId: z.string().uuid(),
  utterance: z.string().min(1).max(4000),
  speakerLabel: z.string().max(60).optional(),
  startedMs: z.number().int().min(0).optional(),
  isPartial: z.boolean().default(false),
  stage: z.enum(["instant_draft", "finalize"]).default("finalize"),
  preliminaryDraft: z.string().max(1500).optional(),
  appendToDraft: z.boolean().default(false),
  detectedTopic: z.string().max(120).optional(),
  saveTranscript: z.boolean().default(true),
  recentTurns: z
    .array(
      z.object({
        speaker: z.string(),
        text: z.string(),
        suggestion: z.string().optional(),
      })
    )
    .max(12)
    .optional(),
  memoryState: z
    .object({
      currentTopic: z.string(),
      rollingSummary: z.string(),
      answeredQuestions: z.array(z.string()),
      unansweredQuestions: z.array(z.string()),
      commitments: z.array(z.string()),
      constraints: z.array(z.string()),
      turnCount: z.number(),
    })
    .optional(),
  rewriteMode: z
    .enum(["default", "shorten", "professional", "simple", "regenerate"])
    .default("default"),
  responseStyle: z.string().max(60).optional(),
  responseLanguage: z.string().max(40).optional(),
  provider: z
    .enum(["openai", "gemini", "anthropic", "nvidia", "openai_compatible"])
    .optional(),
  model: z.string().max(120).optional(),
});

const REWRITE_DIRECTIVES: Record<string, string> = {
  default:
    "Give the single best, natural spoken English reply the user can say right now.",
  shorten:
    "Give a very short, crisp 1-2 sentence spoken response the user can deliver immediately.",
  professional:
    "Use elevated, executive, confident professional phrasing without sounding stiff.",
  simple:
    "Use very simple, clear, everyday English sentences that are effortless to pronounce aloud.",
  regenerate:
    "Offer a fresh alternative angle or phrasing that remains 100% truthful to the profile.",
};

export async function POST(request: Request) {
  const requestStartMs = Date.now();
  const { supabase, user, configured } = await getAuthenticatedContext();
  if (!configured || !supabase) {
    return new Response(JSON.stringify({ error: "Supabase not configured." }), {
      status: 503,
    });
  }
  if (!user) {
    return new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401 });
  }

  const limit = checkRateLimit(`live-respond:${user.id}`, 90, 60_000);
  if (!limit.allowed) {
    return new Response(
      JSON.stringify({ error: `Rate limit reached. Retry in ${limit.retryAfterSec}s.` }),
      { status: 429 }
    );
  }

  const body = await request.json().catch(() => null);
  const parsed = liveRespondSchema.safeParse(body);
  if (!parsed.success) {
    return new Response(JSON.stringify({ error: "Invalid live respond request." }), {
      status: 400,
    });
  }

  const {
    sessionId,
    profileId,
    utterance,
    speakerLabel = "Speaker",
    startedMs = 0,
    isPartial,
    stage,
    preliminaryDraft,
    appendToDraft,
    detectedTopic,
    saveTranscript,
    recentTurns = [],
    memoryState,
    rewriteMode,
    responseStyle,
    responseLanguage,
    provider,
    model,
  } = parsed.data;

  const isInstantDraft = stage === "instant_draft";
  const contextStartMs = Date.now();

  let profile;
  let candidates;
  let retrievedFacts;

  try {
    [profile, candidates, retrievedFacts] = await Promise.all([
      getCachedProfile(supabase, user.id, profileId),
      getCachedAICredentialCandidates(
        supabase,
        user.id,
        provider as AIProviderId | undefined,
        model
      ),
      retrieveFastLiveKnowledge(
        supabase,
        user.id,
        profileId,
        utterance,
        isInstantDraft ? 3 : 5
      ),
    ]);
  } catch (err) {
    return new Response(
      JSON.stringify({
        error: err instanceof Error ? err.message : "No active AI API key configured.",
      }),
      { status: 400 }
    );
  }

  if (!profile) {
    return new Response(JSON.stringify({ error: "AI Profile not found." }), {
      status: 404,
    });
  }

  const contextRetrievalMs = Date.now() - contextStartMs;
  const credential = candidates[0];

  const targetModel = isInstantDraft
    ? selectFastDraftModel(
        credential.provider,
        credential.model,
        credential.baseUrl
      )
    : credential.model;

  const memoryBlock = memoryState
    ? formatMemoryForPrompt(memoryState as SessionMemoryState)
    : "Conversation just started.";

  const compactTurns = recentTurns.slice(isInstantDraft ? -1 : -3);
  const recentTranscriptText =
    compactTurns.length > 0
      ? compactTurns
          .map(
            (t) =>
              `${t.speaker}: ${t.text}${
                t.suggestion ? `\n[Suggested reply]: ${t.suggestion}` : ""
              }`
          )
          .join("\n")
      : "No prior turns.";

  const shouldAppendToDraft = Boolean(
    !isInstantDraft &&
      appendToDraft &&
      preliminaryDraft &&
      preliminaryDraft.trim().split(/\s+/).length >= 6 &&
      rewriteMode === "default"
  );

  const prewarmedHit = !shouldAppendToDraft
    ? matchPrewarmedLiveResponse({
        userId: user.id,
        profile,
        utterance,
        rewriteMode,
        responseLanguage,
      })
    : null;

  const stageDirective = isInstantDraft
    ? `STAGE A — INSTANT RESPONSE PREVIEW:
- The other person is STILL speaking (forming topic: ${detectedTopic || "General"}).
- Output ONLY a short, natural 1-2 sentence tentative opening phrase the user can begin reading immediately.
- Be cautious: never commit to unverified numbers or assume the rest of their question.`
    : shouldAppendToDraft
      ? `STAGE B — SEAMLESS CONTINUATION (PRESERVE DISPLAYED OPENING):
- The screen is ALREADY displaying this exact opening to the user (they may already be speaking it aloud):
  "${preliminaryDraft!.trim()}"
- CRITICAL: Do NOT repeat, rewrite, or contradict that opening.
- Output ONLY the smooth continuation (1-3 sentences) that follows right after that opening so the combined answer handles ALL parts of the speaker's question professionally using confirmed facts.`
      : `STAGE B — INTELLIGENT FINALIZATION:
${
  preliminaryDraft
    ? `- Preliminary opening shown briefly on screen: "${preliminaryDraft.trim()}"
- Provide the complete, natural spoken response directly answering the speaker's exact question with confirmed profile facts.`
    : "- Provide the complete, crisp, natural spoken reply directly answering the speaker's exact question grounded in confirmed profile facts."
}`;

  const systemPrompt = isInstantDraft
    ? [
        `Live Conversation Copilot for ${profile.conversation_objective || "conversation"}. Never invent facts, numbers, or commitments.`,
        `STAGE A PREVIEW (${detectedTopic || "General"}): Output ONLY a natural 1-2 sentence first-person opening in ${responseLanguage || profile.preferred_language || "English"} (${responseStyle || profile.speaking_style}) directly addressing what is being asked. No labels or preambles.`,
        `PROFILE:\n${buildCompactLiveProfileBlock(profile)}`,
        retrievedFacts.length > 0
          ? `FACTS:\n${formatClassifiedKnowledge(retrievedFacts)}`
          : "",
      ]
        .filter(Boolean)
        .join("\n\n")
    : [
        `You are the Live Conversation Copilot assisting the user during a real-time ${
          profile.conversation_objective || "professional"
        } conversation.`,
        TRUTHFULNESS_CORE_DIRECTIVE,
        stageDirective,
        `RESPONSE FORMAT:
- Output ONLY the spoken response the user can say aloud right now (first-person "I"/"we", no preambles, no quotes, no meta phrases like "verified impact" or "design choices" unless asked).
- Answer the exact question asked: if they ask about you ("tell me about yourself"), introduce your role, background, and relevant work from PROFILE CORE directly.
- Language: ${responseLanguage || profile.preferred_language || "English"}.
- Style: ${responseStyle || profile.speaking_style}. ${REWRITE_DIRECTIVES[rewriteMode]}
- Preferences: ${buildCommunicationStyleRules(profile)}`,
        `PROFILE CORE:\n${buildCompactLiveProfileBlock(profile)}`,
        `RELEVANT KNOWLEDGE:\n${formatClassifiedKnowledge(retrievedFacts)}`,
        `MEMORY:\n${memoryBlock}`,
      ].join("\n\n");

  const userPrompt = isInstantDraft
    ? `FORMING SPEECH (${speakerLabel}): "${utterance.trim()}"\n\nGenerate the concise Stage A opening phrase now:`
    : shouldAppendToDraft
      ? `RECENT TURNS:\n${recentTranscriptText}\n\nALREADY DISPLAYED OPENING:\n"${preliminaryDraft!.trim()}"\n\nFULL QUESTION TO ANSWER:\n${speakerLabel}: "${utterance.trim()}"\n\nWrite ONLY the continuation sentences that naturally follow the displayed opening to answer any remaining parts:`
      : `RECENT TURNS:\n${recentTranscriptText}\n\n${
          isPartial
            ? "UPDATED IN-PROGRESS SPEECH:"
            : "COMPLETED QUESTION / STATEMENT:"
        }\n${speakerLabel}: "${utterance.trim()}"\n\nProvide the direct spoken reply now:`;

  const encoder = new TextEncoder();

  const stream = new ReadableStream({
    async start(controller) {
      const sendEvent = (event: string, data: unknown) => {
        try {
          controller.enqueue(
            encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)
          );
        } catch {
          // Stream already closed
        }
      };

      const factsForMeta =
        prewarmedHit && prewarmedHit.factsUsed.length > 0
          ? prewarmedHit.factsUsed
          : retrievedFacts.map((f) => ({
              source_id: f.source_id,
              title: f.title,
              classification: f.classification,
              source_kind: f.source_kind,
            }));

      sendEvent("meta", {
        stage,
        appendToDraft: shouldAppendToDraft,
        modelUsed: prewarmedHit ? "prewarmed-cache" : targetModel,
        factsUsed: factsForMeta,
        contextRetrievalMs,
        isPartial,
        cachedFastHit: Boolean(prewarmedHit),
      });

      let fullText = "";
      let firstTokenMs: number | null = null;
      let retryCount = 0;

      try {
        if (prewarmedHit) {
          firstTokenMs = Math.max(1, Date.now() - requestStartMs);
          sendEvent("telemetry", {
            stage,
            aiTtftMs: firstTokenMs,
            contextRetrievalMs,
            retryCount: 0,
            cachedFastHit: true,
          });
          fullText = prewarmedHit.text;
          sendEvent("delta", { text: fullText });
        } else {
          for await (const chunk of streamWithFailover({
            candidates,
            userId: user.id,
            messages: [
              { role: "system", content: systemPrompt },
              { role: "user", content: userPrompt },
            ],
            temperature: isInstantDraft ? 0.2 : 0.35,
            maxTokens: isInstantDraft ? 65 : 220,
            lowLatency: true,
            timeoutMs: isInstantDraft ? 6500 : 9000,
            isFastDraft: isInstantDraft,
            signal: request.signal,
            onFailover: (info) => sendEvent("failover", info),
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
        }

        const totalMs = Date.now() - requestStartMs;
        const combinedSuggestion = shouldAppendToDraft
          ? `${preliminaryDraft!.trim()} ${fullText.trim()}`.trim()
          : fullText.trim();

        sendEvent("done", {
          stage,
          appendToDraft: shouldAppendToDraft,
          continuationText: fullText.trim(),
          fullText: combinedSuggestion,
          aiTtftMs: firstTokenMs ?? totalMs,
          endToEndMs: totalMs,
          contextRetrievalMs,
          retryCount,
          cachedFastHit: Boolean(prewarmedHit),
        });

        // Persist finalized turns after delivering the final token event to UI
        if (!isPartial && stage === "finalize" && saveTranscript && sessionId) {
          const updatedMemory: SessionMemoryState = memoryState
            ? { ...memoryState }
            : {
                currentTopic:
                  detectedTopic || profile.conversation_objective || "Live Conversation",
                rollingSummary: "",
                answeredQuestions: [],
                unansweredQuestions: [],
                commitments: [],
                constraints: [],
                turnCount: 0,
              };

          if (detectedTopic) {
            updatedMemory.currentTopic = detectedTopic;
          }
          updatedMemory.turnCount = (updatedMemory.turnCount ?? 0) + 1;
          if (utterance.includes("?")) {
            updatedMemory.answeredQuestions = [
              ...updatedMemory.answeredQuestions.slice(-7),
              utterance.trim().slice(0, 140),
            ];
          }
          updatedMemory.rollingSummary = [
            updatedMemory.rollingSummary,
            `${speakerLabel}: ${utterance.trim().slice(0, 120)}`,
          ]
            .filter(Boolean)
            .join(" | ")
            .slice(-800);

          await Promise.all([
            supabase.from("transcript_segments").insert({
              user_id: user.id,
              session_id: sessionId,
              speaker_label: speakerLabel,
              text: utterance.trim(),
              started_ms: startedMs,
              is_final: true,
              ai_suggestion: combinedSuggestion,
              facts_used: retrievedFacts.map((f) => ({
                source_id: f.source_id,
                title: f.title,
                classification: f.classification,
              })),
              latency_metrics: {
                aiTtftMs: firstTokenMs ?? totalMs,
                endToEndMs: totalMs,
              },
            }),
            supabase
              .from("live_sessions")
              .update({ memory_state: updatedMemory })
              .eq("id", sessionId)
              .eq("user_id", user.id),
          ]);
        }
      } catch (err) {
        if (request.signal.aborted) {
          sendEvent("aborted", { reason: "Superseded by newer transcript context" });
        } else {
          sendEvent("error", {
            error:
              err instanceof Error ? err.message : "Live AI response generation failed.",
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
