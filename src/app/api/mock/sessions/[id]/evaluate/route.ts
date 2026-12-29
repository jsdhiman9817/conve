import { NextResponse } from "next/server";
import { getAIAdapter } from "@/lib/ai/registry";
import {
  buildCompactLiveProfileBlock,
  getCachedAICredential,
  getCachedMockSession,
  getCachedProfile,
} from "@/lib/live/context-cache";
import {
  parseInterviewerBrief,
  type CandidateScorecard,
} from "@/lib/mock/interviewer";
import { getAuthenticatedContext } from "@/lib/supabase/server";
import { safeJsonParse } from "@/lib/utils";

export async function POST(
  _request: Request,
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

  let session;
  let credential;
  try {
    [session, credential] = await Promise.all([
      getCachedMockSession(supabase, user.id, sessionId),
      getCachedAICredential(supabase, user.id),
    ]);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "No AI API key configured." },
      { status: 400 }
    );
  }

  if (!session) {
    return NextResponse.json({ error: "Interview session not found." }, { status: 404 });
  }

  const [{ data: turns }, profile] = await Promise.all([
    supabase
      .from("mock_turns")
      .select("*")
      .eq("session_id", sessionId)
      .eq("user_id", user.id)
      .order("turn_index", { ascending: true }),
    getCachedProfile(supabase, user.id, session.profile_id),
  ]);

  const brief = parseInterviewerBrief(session.scenario_notes || "");
  const turnList = turns ?? [];
  const candidateTurns = turnList.filter((t) => t.speaker === "user");

  if (candidateTurns.length === 0) {
    return NextResponse.json(
      { error: "Record or enter at least one candidate answer before generating a final rating." },
      { status: 400 }
    );
  }

  const transcriptText = turnList
    .map(
      (t) =>
        `${t.speaker === "partner" ? "INTERVIEWER" : "CANDIDATE"}: ${t.content}`
    )
    .join("\n");

  const prompt = `Evaluate this completed interview fairly and objectively for the hiring team.
APPLIED ROLE: ${session.counterpart_role}
ORGANIZATION: ${brief.targetCompany || profile?.organization_name || "Organization"}
${brief.roleDescription ? `ROLE DESCRIPTION: ${brief.roleDescription}` : ""}
${brief.personalFocus ? `PERSONAL & MINDSET FOCUS: ${brief.personalFocus}` : ""}
${brief.focusTopics ? `TOPICS TO ASSESS: ${brief.focusTopics}` : ""}

ORGANIZATION CONTEXT:
${profile ? buildCompactLiveProfileBlock(profile) : "N/A"}

FULL INTERVIEW TRANSCRIPT:
${transcriptText}

Return ONLY valid JSON (no markdown fences) with this exact structure:
{
  "overall_score": <1-10 number>,
  "recommendation": "<Strong Hire | Hire | Hold / Follow-up | No Hire>",
  "categories": {
    "intro_motivation": <1-10>,
    "role_skills": <1-10>,
    "behavioral_conflict": <1-10>,
    "communication": <1-10>
  },
  "strengths": ["<strength 1>", "<strength 2>"],
  "concerns": ["<gap or area to verify>", "<concern 2>"],
  "summary": "<clear 2-3 sentence hiring summary in easy, plain English>"
}`;

  const adapter = getAIAdapter(credential.provider);
  const { text } = await adapter.complete({
    apiKey: credential.apiKey,
    model: credential.model,
    baseUrl: credential.baseUrl,
    messages: [
      {
        role: "system",
        content:
          "You are an experienced hiring lead producing an accurate, structured candidate scorecard. Output valid JSON only.",
      },
      { role: "user", content: prompt },
    ],
    temperature: 0.3,
    maxTokens: 700,
    lowLatency: true,
    timeoutMs: 14_000,
  });

  const jsonMatch = text.match(/\{[\s\S]*\}/);
  const fallback: CandidateScorecard = {
    overall_score: 7,
    recommendation: "Hold / Follow-up",
    categories: {
      intro_motivation: 7,
      role_skills: 7,
      behavioral_conflict: 7,
      communication: 7,
    },
    strengths: ["Participated in structured interview discussion."],
    concerns: ["Review detailed role-specific depth in next check-in."],
    summary:
      "Candidate completed the interview. Review individual turn signals for final hiring decision.",
  };

  const scorecard = safeJsonParse<CandidateScorecard>(
    jsonMatch ? jsonMatch[0] : text,
    fallback
  );

  await supabase
    .from("mock_sessions")
    .update({ status: "completed", updated_at: new Date().toISOString() })
    .eq("id", sessionId)
    .eq("user_id", user.id);

  return NextResponse.json({ scorecard });
}
