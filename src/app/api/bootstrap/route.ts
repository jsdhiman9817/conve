import { NextResponse } from "next/server";
import { getAuthenticatedContext } from "@/lib/supabase/server";

export async function GET() {
  const { supabase, user, configured } = await getAuthenticatedContext();
  if (!configured || !supabase) {
    return NextResponse.json({ error: "Supabase not configured." }, { status: 503 });
  }
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const [{ data: profiles }, { data: apiConfigs }, { data: settings }] =
    await Promise.all([
      supabase
        .from("ai_profiles")
        .select(
          "id, name, organization_name, user_role, conversation_objective, preferred_language, english_complexity, formality_level, updated_at"
        )
        .eq("user_id", user.id)
        .eq("is_archived", false)
        .order("updated_at", { ascending: false }),
      supabase
        .from("api_configurations")
        .select(
          "id, category, provider, label, key_preview, base_url, default_model, is_active, last_test_status, last_test_message, last_tested_at, updated_at"
        )
        .eq("user_id", user.id)
        .order("category", { ascending: true }),
      supabase
        .from("user_settings")
        .select("*")
        .eq("user_id", user.id)
        .maybeSingle(),
    ]);

  return NextResponse.json({
    profiles: profiles ?? [],
    configurations: (apiConfigs ?? []).map((row) => ({
      ...row,
      has_key: Boolean(row.key_preview),
    })),
    settings: settings ?? {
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
