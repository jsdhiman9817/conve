import { NextResponse } from "next/server";
import { z } from "zod";
import { invalidateProfileCaches } from "@/lib/live/context-cache";
import { getAuthenticatedContext } from "@/lib/supabase/server";

const updateDocSchema = z.object({
  classification: z.enum([
    "confirmed_fact",
    "awaiting_verification",
    "assumption",
    "missing_info",
    "hypothetical_example",
    "approved_template",
  ]),
});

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
  const parsed = updateDocSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid classification." }, { status: 400 });
  }

  const { data, error } = await supabase
    .from("knowledge_documents")
    .update({ classification: parsed.data.classification })
    .eq("id", id)
    .eq("user_id", user.id)
    .select("*")
    .maybeSingle();

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
  if (!data) {
    return NextResponse.json({ error: "Document not found." }, { status: 404 });
  }

  invalidateProfileCaches(user.id, data.profile_id);
  return NextResponse.json({ document: data });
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
    .from("knowledge_documents")
    .delete()
    .eq("id", id)
    .eq("user_id", user.id);

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  invalidateProfileCaches(user.id);
  return NextResponse.json({ ok: true });
}
