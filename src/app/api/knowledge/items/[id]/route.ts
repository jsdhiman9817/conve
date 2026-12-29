import { NextResponse } from "next/server";
import { z } from "zod";
import { generateEmbeddingIfAvailable } from "@/lib/knowledge/retriever";
import { invalidateProfileCaches } from "@/lib/live/context-cache";
import { getAuthenticatedContext } from "@/lib/supabase/server";

const updateItemSchema = z.object({
  itemType: z.enum(["fact", "note", "faq", "approved_answer", "statistic", "link"]).optional(),
  classification: z
    .enum([
      "confirmed_fact",
      "awaiting_verification",
      "assumption",
      "missing_info",
      "hypothetical_example",
      "approved_template",
    ])
    .optional(),
  title: z.string().min(1).max(200).optional(),
  content: z.string().min(1).max(12000).optional(),
  sourceUrl: z.string().url().max(500).nullable().optional().or(z.literal("")),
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
  const parsed = updateItemSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid update payload." }, { status: 400 });
  }

  const { data: existing } = await supabase
    .from("knowledge_items")
    .select("id, title, content")
    .eq("id", id)
    .eq("user_id", user.id)
    .maybeSingle();

  if (!existing) {
    return NextResponse.json({ error: "Knowledge item not found." }, { status: 404 });
  }

  const nextTitle = parsed.data.title?.trim() ?? existing.title;
  const nextContent = parsed.data.content?.trim() ?? existing.content;
  const textChanged =
    parsed.data.title !== undefined || parsed.data.content !== undefined;

  const embedding = textChanged
    ? await generateEmbeddingIfAvailable(supabase, user.id, `${nextTitle}\n${nextContent}`)
    : undefined;

  const updateData: Record<string, unknown> = {};
  if (parsed.data.itemType !== undefined) updateData.item_type = parsed.data.itemType;
  if (parsed.data.classification !== undefined)
    updateData.classification = parsed.data.classification;
  if (parsed.data.title !== undefined) updateData.title = nextTitle;
  if (parsed.data.content !== undefined) updateData.content = nextContent;
  if (parsed.data.sourceUrl !== undefined)
    updateData.source_url = parsed.data.sourceUrl || null;
  if (embedding !== undefined) updateData.embedding = embedding;

  const { data, error } = await supabase
    .from("knowledge_items")
    .update(updateData)
    .eq("id", id)
    .eq("user_id", user.id)
    .select(
      "id, user_id, profile_id, item_type, classification, title, content, source_url, created_at, updated_at"
    )
    .single();

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  invalidateProfileCaches(user.id, data?.profile_id);
  return NextResponse.json({ item: data });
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
    .from("knowledge_items")
    .delete()
    .eq("id", id)
    .eq("user_id", user.id);

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  invalidateProfileCaches(user.id);
  return NextResponse.json({ ok: true });
}
