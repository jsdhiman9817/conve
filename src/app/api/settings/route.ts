import { NextResponse } from "next/server";
import { z } from "zod";
import { getAuthenticatedContext } from "@/lib/supabase/server";

const settingsSchema = z.object({
  theme: z.enum(["dark", "light"]).optional(),
  default_ai_provider: z
    .enum(["openai", "gemini", "anthropic", "nvidia", "openai_compatible"])
    .nullable()
    .optional(),
  default_ai_model: z.string().max(120).nullable().optional(),
  default_stt_provider: z
    .enum([
      "deepgram",
      "openai_realtime",
      "openai_whisper",
      "groq_whisper",
      "browser_speech",
    ])
    .nullable()
    .optional(),
  default_input_language: z.string().max(24).optional(),
  default_response_language: z.string().max(40).optional(),
  save_transcripts: z.boolean().optional(),
  show_consent_notice: z.boolean().optional(),
  auto_scroll_transcript: z.boolean().optional(),
});

export async function GET() {
  const { supabase, user, configured } = await getAuthenticatedContext();
  if (!configured || !supabase) {
    return NextResponse.json({ error: "Supabase not configured." }, { status: 503 });
  }
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { data, error } = await supabase
    .from("user_settings")
    .select("*")
    .eq("user_id", user.id)
    .maybeSingle();

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({
    settings: data ?? {
      user_id: user.id,
      theme: "dark",
      default_ai_provider: null,
      default_ai_model: null,
      default_stt_provider: "browser_speech",
      default_input_language: "en-US",
      default_response_language: "English",
      save_transcripts: true,
      show_consent_notice: true,
      auto_scroll_transcript: true,
    },
  });
}

export async function PUT(request: Request) {
  const { supabase, user, configured } = await getAuthenticatedContext();
  if (!configured || !supabase) {
    return NextResponse.json({ error: "Supabase not configured." }, { status: 503 });
  }
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = await request.json().catch(() => null);
  const parsed = settingsSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid settings payload.", details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const { data, error } = await supabase
    .from("user_settings")
    .upsert({ user_id: user.id, ...parsed.data }, { onConflict: "user_id" })
    .select("*")
    .single();

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({ settings: data });
}
