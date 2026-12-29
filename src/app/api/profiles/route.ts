import { NextResponse } from "next/server";
import { z } from "zod";
import { getAuthenticatedContext } from "@/lib/supabase/server";

const profilePayloadSchema = z.object({
  name: z.string().min(1, "Profile name is required").max(120),
  description: z.string().max(1000).optional(),
  conversation_objective: z.string().max(2000).optional(),
  user_introduction: z.string().max(4000).optional(),
  organization_name: z.string().max(200).optional(),
  user_role: z.string().max(200).optional(),
  organization_details: z.string().max(6000).optional(),
  mission_vision: z.string().max(4000).optional(),
  products_services: z.string().max(6000).optional(),
  events_achievements: z.string().max(6000).optional(),
  audience_info: z.string().max(4000).optional(),
  previous_activities: z.string().max(6000).optional(),
  current_projects: z.string().max(6000).optional(),
  expected_topics: z.string().max(4000).optional(),
  desired_outcomes: z.string().max(4000).optional(),
  important_points: z.string().max(6000).optional(),
  anticipated_questions: z.string().max(6000).optional(),
  user_questions: z.string().max(4000).optional(),
  negotiation_requirements: z.string().max(4000).optional(),
  budget_partnership_details: z.string().max(6000).optional(),
  preferred_language: z.string().max(50).optional(),
  english_complexity: z.enum(["simple", "clear_natural", "executive"]).optional(),
  formality_level: z
    .enum(["casual", "balanced", "professional", "formal"])
    .optional(),
  response_length: z.enum(["brief", "concise", "detailed"]).optional(),
  professional_tone: z.string().max(80).optional(),
  speaking_style: z.string().max(80).optional(),
  custom_instructions: z.string().max(12000).optional(),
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
  const includeArchived = searchParams.get("archived") === "true";
  const fields = searchParams.get("fields");
  const selectColumns =
    fields === "summary"
      ? "id, name, organization_name, user_role, conversation_objective, preferred_language, updated_at"
      : "*";

  let query = supabase
    .from("ai_profiles")
    .select(selectColumns)
    .eq("user_id", user.id)
    .order("updated_at", { ascending: false });

  if (!includeArchived) {
    query = query.eq("is_archived", false);
  }

  const { data, error } = await query;
  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({ profiles: data ?? [] });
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
  const parsed = profilePayloadSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid profile data.", details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const { data, error } = await supabase
    .from("ai_profiles")
    .insert({
      user_id: user.id,
      ...parsed.data,
    })
    .select("*")
    .single();

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({ profile: data }, { status: 201 });
}
