import { NextResponse } from "next/server";
import { z } from "zod";
import { getAIAdapter } from "@/lib/ai/registry";
import {
  formatClassifiedKnowledge,
  formatProfileSummaryBlock,
  retrieveProfileContext,
} from "@/lib/knowledge/retriever";
import {
  getCachedAICredential,
  getCachedProfile,
  setCachedMockSession,
  warmProfileLiveContext,
} from "@/lib/live/context-cache";
import {
  composeInterviewerBrief,
  ENGLISH_LEVEL_OPTIONS,
  INTERVIEW_STYLE_OPTIONS,
} from "@/lib/mock/interviewer";
import { getAuthenticatedContext } from "@/lib/supabase/server";
import type { AIProfile, MockSession } from "@/types/domain";

const createMockSchema = z.object({
  profileId: z.string().uuid(),
  interviewMode: z
    .enum(["host_interviewer", "practice_candidate"])
    .optional()
    .default("host_interviewer"),
  candidateName: z.string().max(100).optional(),
  counterpartRole: z.string().min(2).max(120),
  targetCompany: z.string().max(160).optional(),
  roleDescription: z.string().max(1500).optional(),
  personalFocus: z.string().max(800).optional(),
  focusTopics: z.string().max(600).optional(),
  interviewStyle: z
    .enum(["realistic", "supportive", "challenging", "rapid_fire"])
    .optional(),
  englishLevel: z.enum(["easy", "natural", "executive"]).optional().default("easy"),
  durationMinutes: z.number().int().min(3).max(120).optional().default(15),
  allowHinglish: z.boolean().optional().default(true),
  scenarioNotes: z.string().max(2000).optional(),
  provider: z
    .enum(["openai", "gemini", "anthropic", "nvidia", "openai_compatible"])
    .optional(),
  model: z.string().max(120).optional(),
});

export async function GET(request: Request) {
  const { supabase, user, configured } = await getAuthenticatedContext();
  if (!configured || !supabase) {
    return NextResponse.json({ error: "Supabase not configured." }, { status: 503 });
  }
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { searchParams } = new URL(request.url);
  const profileId = searchParams.get("profileId");

  let query = supabase
    .from("mock_sessions")
    .select("*")
    .eq("user_id", user.id)
    .order("updated_at", { ascending: false });

  if (profileId) {
    query = query.eq("profile_id", profileId);
  }

  const { data, error } = await query;
  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({ sessions: data ?? [] });
}

export async function POST(request: Request) {
  const { supabase, user, configured } = await getAuthenticatedContext();
  if (!configured || !supabase) {
    return NextResponse.json({ error: "Supabase not configured." }, { status: 503 });
  }
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = await request.json().catch(() => null);
  const parsed = createMockSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid mock session setup." }, { status: 400 });
  }

  const {
    profileId,
    interviewMode,
    candidateName = "",
    counterpartRole,
    targetCompany = "",
    roleDescription = "",
    personalFocus = "",
    focusTopics = "",
    interviewStyle = "realistic",
    englishLevel = "easy",
    durationMinutes = 15,
    allowHinglish = true,
    scenarioNotes = "",
    provider,
    model,
  } = parsed.data;

  let profile: AIProfile | null;
  let credential;
  let contextItems;

  try {
    [profile, credential, contextItems] = await Promise.all([
      getCachedProfile(supabase, user.id, profileId),
      getCachedAICredential(supabase, user.id, provider, model),
      retrieveProfileContext(
        supabase,
        user.id,
        profileId,
        `${counterpartRole} ${roleDescription} ${focusTopics} ${targetCompany} ${scenarioNotes}`,
        6
      ),
    ]);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "No AI API key configured." },
      { status: 400 }
    );
  }

  if (!profile) {
    return NextResponse.json({ error: "Profile not found." }, { status: 404 });
  }

  // Warm fast live snapshot in background for low-latency subsequent turns
  void warmProfileLiveContext(supabase, user.id, profileId, provider, model);

  const resolvedCompany =
    targetCompany.trim() || profile.organization_name?.trim() || "";

  const composedNotes = composeInterviewerBrief({
    interviewMode,
    candidateName,
    targetCompany: resolvedCompany,
    roleDescription,
    personalFocus,
    focusTopics,
    interviewStyle,
    englishLevel,
    durationMinutes,
    allowHinglish,
    customDetails: scenarioNotes,
  });

  const styleMeta =
    INTERVIEW_STYLE_OPTIONS.find((s) => s.id === interviewStyle) ??
    INTERVIEW_STYLE_OPTIONS[0];
  const engMeta =
    ENGLISH_LEVEL_OPTIONS.find((e) => e.id === englishLevel) ??
    ENGLISH_LEVEL_OPTIONS[0];

  const adapter = getAIAdapter(credential.provider);

  const systemPrompt =
    interviewMode === "host_interviewer"
      ? `You are an AI Interview Copilot helping a real interviewer${resolvedCompany ? ` at ${resolvedCompany}` : ""} conduct a ${durationMinutes}-minute structured interview.

CRITICAL APPLIED ROLE (HIGHEST PRIORITY):
- The candidate is interviewing strictly for the role of: "${counterpartRole}".
${roleDescription ? `- Role Description & Expectations: ${roleDescription}` : ""}
${focusTopics ? `- Key Topics / Skills to Evaluate: ${focusTopics}` : ""}
${personalFocus ? `- Personal & Mindset Areas to Explore Early (e.g. college, current work, mindset): ${personalFocus}` : ""}

PHASE 1 — OPENING (INTRO & PERSONAL FIT):
${candidateName.trim() ? `- Candidate Name: ${candidateName.trim()}. Give a warm greeting using their first name + ask a natural introductory question (background, college/current work, why ${counterpartRole}).` : `- Candidate Name was NOT provided. Give a warm, welcoming greeting together with a natural "Tell me about yourself..." question covering their background and what sparked their interest in ${counterpartRole}${resolvedCompany ? ` at ${resolvedCompany}` : ""}.`}
- English Level: ${engMeta.label} — ${engMeta.promptHint}
- Style: ${styleMeta.label} — ${styleMeta.promptHint}

Write ONLY the exact natural spoken greeting + first opening question together (2 short sentences max) that the human interviewer can say right now. NO speaker labels.

ORGANIZATION CONTEXT (${resolvedCompany || "Company"}):
${formatProfileSummaryBlock(profile as AIProfile)}

KNOWLEDGE CONTEXT:
${formatClassifiedKnowledge(contextItems)}`
      : `You are acting as a real, friendly ${counterpartRole}${resolvedCompany ? ` at ${resolvedCompany}` : ""} having a natural conversation with the user.
Style: ${styleMeta.label} — ${styleMeta.promptHint}
English Level: ${engMeta.label} — ${engMeta.promptHint}
Start with a warm, realistic greeting together with ONE clear opening question directly tailored to their profile and interview brief.
Keep it concise (2 sentences max) so it reads naturally on screen and sounds human spoken aloud.

CONTEXT ABOUT THE USER'S PROFILE:
${formatProfileSummaryBlock(profile as AIProfile)}

KNOWLEDGE CONTEXT:
${formatClassifiedKnowledge(contextItems)}

INTERVIEWER BRIEF & DETAILS:
${composedNotes || "Standard realistic conversation."}`;

  const { text: openingQuestion } = await adapter.complete({
    apiKey: credential.apiKey,
    model: credential.model,
    baseUrl: credential.baseUrl,
    messages: [
      { role: "system", content: systemPrompt },
      {
        role: "user",
        content:
          interviewMode === "host_interviewer"
            ? "Generate the single best opening question for me to ask the candidate right now."
            : "Begin the interview now with your opening greeting and first question.",
      },
    ],
    temperature: 0.6,
    maxTokens: 220,
    lowLatency: true,
    timeoutMs: 12_000,
  });

  const { data: session, error: sessionErr } = await supabase
    .from("mock_sessions")
    .insert({
      user_id: user.id,
      profile_id: profileId,
      counterpart_role: counterpartRole,
      scenario_notes: composedNotes,
      status: "active",
    })
    .select("*")
    .single();

  if (sessionErr || !session) {
    return NextResponse.json(
      { error: sessionErr?.message || "Failed to create mock session." },
      { status: 500 }
    );
  }

  setCachedMockSession(user.id, session as MockSession);

  const { data: firstTurn } = await supabase
    .from("mock_turns")
    .insert({
      user_id: user.id,
      session_id: session.id,
      turn_index: 0,
      speaker: "partner",
      content: openingQuestion.trim(),
    })
    .select("*")
    .single();

  return NextResponse.json({ session, turns: firstTurn ? [firstTurn] : [] }, { status: 201 });
}
