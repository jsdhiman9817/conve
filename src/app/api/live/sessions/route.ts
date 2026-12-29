import { NextResponse } from "next/server";
import { z } from "zod";
import {
  getCachedProfile,
  warmProfileLiveContext,
} from "@/lib/live/context-cache";
import { createInitialSessionMemory } from "@/lib/live/memory";
import { getAuthenticatedContext } from "@/lib/supabase/server";
import type { AIProviderId } from "@/types/domain";

const createSessionSchema = z.object({
  profileId: z.string().uuid(),
  title: z.string().min(1).max(160).optional(),
  sttProvider: z.enum([
    "deepgram",
    "openai_realtime",
    "openai_whisper",
    "groq_whisper",
    "browser_speech",
  ]),
  aiProvider: z.enum(["openai", "gemini", "anthropic", "nvidia", "openai_compatible"]),
  aiModel: z.string().min(1).max(120),
  inputLanguage: z.string().max(24).optional(),
  responseLanguage: z.string().max(40).optional(),
  responseStyle: z.string().max(60).optional(),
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
  const queryText = searchParams.get("q")?.trim() || "";
  const profileId = searchParams.get("profileId")?.trim() || "";

  let query = supabase
    .from("live_sessions")
    .select(
      "id, profile_id, title, stt_provider, ai_provider, ai_model, status, started_at, ended_at, ai_profiles(id, name, organization_name)"
    )
    .eq("user_id", user.id)
    .order("started_at", { ascending: false })
    .limit(100);

  if (profileId) {
    query = query.eq("profile_id", profileId);
  }
  if (queryText) {
    query = query.or(`title.ilike.%${queryText}%,summary.ilike.%${queryText}%`);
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
  const parsed = createSessionSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid live session payload.", details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const profile = await getCachedProfile(supabase, user.id, parsed.data.profileId);

  if (!profile) {
    return NextResponse.json({ error: "Profile not found." }, { status: 404 });
  }

  const { data: session, error } = await supabase
    .from("live_sessions")
    .insert({
      user_id: user.id,
      profile_id: parsed.data.profileId,
      title:
        parsed.data.title?.trim() ||
        `${profile.name} — ${new Date().toLocaleDateString("en-US", {
          month: "short",
          day: "numeric",
        })}`,
      stt_provider: parsed.data.sttProvider,
      ai_provider: parsed.data.aiProvider,
      ai_model: parsed.data.aiModel,
      input_language: parsed.data.inputLanguage || "en-US",
      response_language: parsed.data.responseLanguage || "English",
      response_style: parsed.data.responseStyle || "natural_spoken",
      status: "active",
      memory_state: createInitialSessionMemory(),
    })
    .select("*")
    .single();

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  await Promise.all([
    supabase
      .from("ai_profiles")
      .update({ last_used_at: new Date().toISOString() })
      .eq("id", profile.id),
    warmProfileLiveContext(
      supabase,
      user.id,
      profile.id,
      parsed.data.aiProvider as AIProviderId,
      parsed.data.aiModel
    ),
  ]);

  return NextResponse.json({ session }, { status: 201 });
}

export async function DELETE() {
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
    .eq("user_id", user.id);

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({ ok: true });
}
