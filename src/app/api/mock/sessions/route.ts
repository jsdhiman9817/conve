import { NextResponse } from "next/server";
import { z } from "zod";
import { completeWithFailover } from "@/lib/ai/failover";
import {
  formatClassifiedKnowledge,
  formatProfileSummaryBlock,
  retrieveProfileContext,
} from "@/lib/knowledge/retriever";
import {
  getCachedAICredentialCandidates,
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
  durationMinutes: z.number().int().min(1).max(240).optional().default(15),
  allowHinglish: z.boolean().optional().default(true),
  scenarioNotes: z.string().max(4000).optional(),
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
  let candidates;
  let contextItems;

  try {
    [profile, candidates, contextItems] = await Promise.all([
      getCachedProfile(supabase, user.id, profileId),
      getCachedAICredentialCandidates(supabase, user.id, provider, model),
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

  let openingQuestion = "";
  if (interviewMode === "host_interviewer") {
    const firstName = candidateName.trim().split(/\s+/)[0];
    openingQuestion = firstName
      ? `Hi ${firstName}, thanks for joining today! How are you doing?`
      : "Hi, thanks for joining today! How are you doing?";
  } else {
    const systemPrompt = `You are acting as a real, friendly ${counterpartRole}${resolvedCompany ? ` at ${resolvedCompany}` : ""} having a natural conversation with the user.
Style: ${styleMeta.label} — ${styleMeta.promptHint}
English Level: ${engMeta.label} — ${engMeta.promptHint}
Start with a warm greeting together with ONE short opening question (1-2 lines max) tailored to their profile and interview brief.

CONTEXT ABOUT THE USER'S PROFILE:
${formatProfileSummaryBlock(profile as AIProfile)}

KNOWLEDGE CONTEXT:
${formatClassifiedKnowledge(contextItems)}

INTERVIEWER BRIEF & DETAILS:
${composedNotes || "Standard realistic conversation."}`;

    const completion = await completeWithFailover({
      candidates,
      userId: user.id,
      messages: [
        { role: "system", content: systemPrompt },
        {
          role: "user",
          content: "Begin the interview now with your opening greeting and first question.",
        },
      ],
      temperature: 0.55,
      maxTokens: 140,
      lowLatency: true,
      timeoutMs: 10_000,
    });
    openingQuestion = completion.text;
  }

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
