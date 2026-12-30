import { NextResponse } from "next/server";
import { z } from "zod";
import {
  getCachedMockSession,
  invalidateProfileCaches,
} from "@/lib/live/context-cache";
import { getAuthenticatedContext } from "@/lib/supabase/server";

const learnSchema = z.object({
  likedQuestions: z.array(z.string().max(400)).max(12).optional().default([]),
  skippedQuestions: z.array(z.string().max(400)).max(12).optional().default([]),
  customQuestions: z.array(z.string().max(400)).max(12).optional().default([]),
  preferredNotes: z.string().max(500).optional(),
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
  const parsed = learnSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid learning payload." }, { status: 400 });
  }

  const session = await getCachedMockSession(supabase, user.id, sessionId);
  if (!session) {
    return NextResponse.json({ error: "Interview session not found." }, { status: 404 });
  }

  const { likedQuestions, skippedQuestions, customQuestions, preferredNotes } =
    parsed.data;

  const mergedQuestions = Array.from(
    new Set([...likedQuestions, ...customQuestions].map((q) => q.trim()).filter(Boolean))
  ).slice(-10);
  const mergedSkipped = Array.from(
    new Set(skippedQuestions.map((q) => q.trim()).filter(Boolean))
  ).slice(-8);

  const lines: string[] = [
    `Role Focus Learned: ${session.counterpart_role}`,
  ];
  if (mergedQuestions.length > 0) {
    lines.push("Preferred & Custom Interviewer Questions:");
    for (const q of mergedQuestions) lines.push(`- ${q}`);
  }
  if (mergedSkipped.length > 0) {
    lines.push("Angles Skipped / Avoided by Interviewer:");
    for (const q of mergedSkipped) lines.push(`- ${q}`);
  }
  if (preferredNotes?.trim()) {
    lines.push(`Style Note: ${preferredNotes.trim()}`);
  }

  const playbookContent = lines.join("\n").slice(0, 1800);

  const { data: existing } = await supabase
    .from("knowledge_items")
    .select("id, content")
    .eq("user_id", user.id)
    .eq("profile_id", session.profile_id)
    .eq("title", "Interviewer Playbook")
    .maybeSingle();

  if (existing?.id) {
    await supabase
      .from("knowledge_items")
      .update({
        content: playbookContent,
        classification: "approved_template",
        updated_at: new Date().toISOString(),
      })
      .eq("id", existing.id)
      .eq("user_id", user.id);
  } else {
    await supabase.from("knowledge_items").insert({
      user_id: user.id,
      profile_id: session.profile_id,
      item_type: "approved_answer",
      classification: "approved_template",
      title: "Interviewer Playbook",
      content: playbookContent,
    });
  }

  invalidateProfileCaches(user.id, session.profile_id);
  return NextResponse.json({ ok: true, savedQuestions: mergedQuestions.length });
}
