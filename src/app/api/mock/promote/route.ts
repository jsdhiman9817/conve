import { NextResponse } from "next/server";
import { z } from "zod";
import { generateEmbeddingIfAvailable } from "@/lib/knowledge/retriever";
import { getAuthenticatedContext } from "@/lib/supabase/server";

const promoteSchema = z.object({
  turnId: z.string().uuid(),
  profileId: z.string().uuid(),
  title: z.string().min(2).max(200),
  content: z.string().min(2).max(8000),
});

export async function POST(request: Request) {
  const { supabase, user, configured } = await getAuthenticatedContext();
  if (!configured || !supabase) {
    return NextResponse.json({ error: "Supabase not configured." }, { status: 503 });
  }
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = await request.json().catch(() => null);
  const parsed = promoteSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid promote payload." }, { status: 400 });
  }

  const { turnId, profileId, title, content } = parsed.data;
  const embedding = await generateEmbeddingIfAvailable(
    supabase,
    user.id,
    `${title}\n${content}`
  );

  const { data: item, error: itemErr } = await supabase
    .from("knowledge_items")
    .insert({
      user_id: user.id,
      profile_id: profileId,
      item_type: "approved_answer",
      classification: "approved_template",
      title: title.trim(),
      content: content.trim(),
      embedding,
    })
    .select("*")
    .single();

  if (itemErr) {
    return NextResponse.json({ error: itemErr.message }, { status: 500 });
  }

  await supabase
    .from("mock_turns")
    .update({ promoted_to_knowledge: true })
    .eq("id", turnId)
    .eq("user_id", user.id);

  return NextResponse.json({ item }, { status: 201 });
}
