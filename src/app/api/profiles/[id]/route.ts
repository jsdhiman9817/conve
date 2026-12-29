import { NextResponse } from "next/server";
import { z } from "zod";
import { invalidateProfileCaches } from "@/lib/live/context-cache";
import { getAuthenticatedContext } from "@/lib/supabase/server";

const updateProfileSchema = z.object({
  name: z.string().min(1).max(120).optional(),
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
  is_archived: z.boolean().optional(),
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

  const { data, error } = await supabase
    .from("ai_profiles")
    .select("*")
    .eq("id", id)
    .eq("user_id", user.id)
    .maybeSingle();

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
  if (!data) {
    return NextResponse.json({ error: "Profile not found." }, { status: 404 });
  }

  invalidateProfileCaches(user.id, id);
  return NextResponse.json({ profile: data });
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
  const parsed = updateProfileSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid profile update.", details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const { data, error } = await supabase
    .from("ai_profiles")
    .update(parsed.data)
    .eq("id", id)
    .eq("user_id", user.id)
    .select("*")
    .maybeSingle();

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
  if (!data) {
    return NextResponse.json({ error: "Profile not found." }, { status: 404 });
  }

  invalidateProfileCaches(user.id, id);
  return NextResponse.json({ profile: data });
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
    .from("ai_profiles")
    .delete()
    .eq("id", id)
    .eq("user_id", user.id);

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({ ok: true });
}
