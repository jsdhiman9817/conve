import { NextResponse } from "next/server";
import { z } from "zod";
import { generateEmbeddingIfAvailable } from "@/lib/knowledge/retriever";
import { invalidateProfileCaches } from "@/lib/live/context-cache";
import { getAuthenticatedContext } from "@/lib/supabase/server";

const createItemSchema = z.object({
  profileId: z.string().uuid(),
  itemType: z.enum(["fact", "note", "faq", "approved_answer", "statistic", "link"]),
  classification: z.enum([
    "confirmed_fact",
    "awaiting_verification",
    "assumption",
    "missing_info",
    "hypothetical_example",
    "approved_template",
  ]),
  title: z.string().min(1).max(200),
  content: z.string().min(1).max(12000),
  sourceUrl: z.string().url().max(500).nullable().optional().or(z.literal("")),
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
  const profileId = searchParams.get("profileId");
  if (!profileId) {
    return NextResponse.json({ error: "profileId is required." }, { status: 400 });
  }

  const { data, error } = await supabase
    .from("knowledge_items")
    .select(
      "id, user_id, profile_id, item_type, classification, title, content, source_url, created_at, updated_at"
    )
    .eq("user_id", user.id)
    .eq("profile_id", profileId)
    .order("updated_at", { ascending: false });

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({ items: data ?? [] });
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
  const parsed = createItemSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid knowledge item.", details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const { profileId, itemType, classification, title, content, sourceUrl } = parsed.data;

  // Verify profile ownership so profiles can never cross-contaminate
  const { data: profile } = await supabase
    .from("ai_profiles")
    .select("id")
    .eq("id", profileId)
    .eq("user_id", user.id)
    .maybeSingle();

  if (!profile) {
    return NextResponse.json({ error: "Profile not found." }, { status: 404 });
  }

  const embedding = await generateEmbeddingIfAvailable(
    supabase,
    user.id,
    `${title}\n${content}`
  );

  const { data, error } = await supabase
    .from("knowledge_items")
    .insert({
      user_id: user.id,
      profile_id: profileId,
      item_type: itemType,
      classification,
      title: title.trim(),
      content: content.trim(),
      source_url: sourceUrl ? sourceUrl.trim() : null,
      embedding,
    })
    .select(
      "id, user_id, profile_id, item_type, classification, title, content, source_url, created_at, updated_at"
    )
    .single();

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  invalidateProfileCaches(user.id, profileId);
  return NextResponse.json({ item: data }, { status: 201 });
}
