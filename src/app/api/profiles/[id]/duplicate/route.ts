import { NextResponse } from "next/server";
import { getAuthenticatedContext } from "@/lib/supabase/server";

export async function POST(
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

  const { data: source, error: fetchError } = await supabase
    .from("ai_profiles")
    .select("*")
    .eq("id", id)
    .eq("user_id", user.id)
    .maybeSingle();

  if (fetchError || !source) {
    return NextResponse.json({ error: "Profile not found." }, { status: 404 });
  }

  const clonePayload = { ...source };
  delete clonePayload.id;
  delete clonePayload.created_at;
  delete clonePayload.updated_at;
  delete clonePayload.last_used_at;

  const { data: copy, error: insertError } = await supabase
    .from("ai_profiles")
    .insert({
      ...clonePayload,
      user_id: user.id,
      name: `${source.name} (Copy)`,
      is_archived: false,
    })
    .select("*")
    .single();

  if (insertError) {
    return NextResponse.json({ error: insertError.message }, { status: 500 });
  }

  // Also clone manual knowledge items strictly into the new profile
  const { data: items } = await supabase
    .from("knowledge_items")
    .select("item_type, classification, title, content, source_url, embedding")
    .eq("user_id", user.id)
    .eq("profile_id", id);

  if (items && items.length > 0) {
    await supabase.from("knowledge_items").insert(
      items.map((item) => ({
        ...item,
        user_id: user.id,
        profile_id: copy.id,
      }))
    );
  }

  return NextResponse.json({ profile: copy }, { status: 201 });
}
