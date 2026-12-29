import { NextResponse } from "next/server";
import { z } from "zod";
import { getAIAdapter } from "@/lib/ai/registry";
import { resolveAICredential } from "@/lib/services/api-config";
import { getAuthenticatedContext } from "@/lib/supabase/server";
import type { AIProviderId } from "@/types/domain";

const patchSessionSchema = z.object({
  title: z.string().min(1).max(160).optional(),
  user_notes: z.string().max(12000).optional(),
  status: z.enum(["active", "ended"]).optional(),
});

export async function GET(
  _req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  const { supabase, user, configured } = await getAuthenticatedContext();
  if (!configured || !supabase) {
    return NextResponse.json({ error: "Supabase not configured." }, { status: 503 });
  }
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { data: session } = await supabase
    .from("live_sessions")
    .select("*, ai_profiles(id, name, organization_name)")
    .eq("id", id)
    .eq("user_id", user.id)
    .maybeSingle();

  if (!session) {
    return NextResponse.json({ error: "Session not found." }, { status: 404 });
  }

  const { data: segments, error } = await supabase
    .from("transcript_segments")
    .select("*")
    .eq("session_id", id)
    .eq("user_id", user.id)
    .order("started_ms", { ascending: true })
    .order("created_at", { ascending: true });

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({ session, segments: segments ?? [] });
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  const { supabase, user, configured } = await getAuthenticatedContext();
  if (!configured || !supabase) {
    return NextResponse.json({ error: "Supabase not configured." }, { status: 503 });
  }
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = await request.json().catch(() => null);
  const parsed = patchSessionSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid session update." }, { status: 400 });
  }

  const { data: existing } = await supabase
    .from("live_sessions")
    .select("*")
    .eq("id", id)
    .eq("user_id", user.id)
    .maybeSingle();

  if (!existing) {
    return NextResponse.json({ error: "Session not found." }, { status: 404 });
  }

  const updateFields: Record<string, unknown> = {};
  if (parsed.data.title !== undefined) updateFields.title = parsed.data.title.trim();
  if (parsed.data.user_notes !== undefined)
    updateFields.user_notes = parsed.data.user_notes;

  if (parsed.data.status === "ended" && existing.status !== "ended") {
    updateFields.status = "ended";
    updateFields.ended_at = new Date().toISOString();

    // Generate a concise factual post-session summary if transcript segments exist
    const { data: segments } = await supabase
      .from("transcript_segments")
      .select("speaker_label, text, ai_suggestion")
      .eq("session_id", id)
      .eq("user_id", user.id)
      .order("started_ms", { ascending: true });

    if (segments && segments.length > 0) {
      try {
        const cred = await resolveAICredential(
          supabase,
          user.id,
          existing.ai_provider as AIProviderId,
          existing.ai_model
        );
        const adapter = getAIAdapter(cred.provider);
        const transcriptBlob = segments
          .map((s) => `${s.speaker_label}: ${s.text}`)
          .join("\n")
          .slice(0, 8000);
        const { text: summaryText } = await adapter.complete({
          apiKey: cred.apiKey,
          model: cred.model,
          baseUrl: cred.baseUrl,
          messages: [
            {
              role: "system",
              content:
                "Summarize this live conversation concisely in 3-5 bullet points: key topics discussed, questions asked, and any follow-ups needed. Only cite what appears in the transcript.",
            },
            { role: "user", content: transcriptBlob },
          ],
          temperature: 0.2,
          maxTokens: 350,
        });
        updateFields.summary = summaryText.trim();
      } catch {
        // Keep ending session resilient even if summary call fails
      }
    }
  }

  const { data, error } = await supabase
    .from("live_sessions")
    .update(updateFields)
    .eq("id", id)
    .eq("user_id", user.id)
    .select("*")
    .single();

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({ session: data });
}

export async function DELETE(
  _req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  const { supabase, user, configured } = await getAuthenticatedContext();
  if (!configured || !supabase) {
    return NextResponse.json({ error: "Supabase not configured." }, { status: 503 });
  }
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { error } = await supabase
    .from("live_sessions")
    .delete()
    .eq("id", id)
    .eq("user_id", user.id);

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({ ok: true });
}
