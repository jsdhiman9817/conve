import { NextResponse } from "next/server";
import { z } from "zod";
import { retrieveProfileContext } from "@/lib/knowledge/retriever";
import { getAuthenticatedContext } from "@/lib/supabase/server";

const searchSchema = z.object({
  profileId: z.string().uuid(),
  query: z.string().min(1).max(500),
  limit: z.number().int().min(1).max(20).optional(),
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
  const parsed = searchSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid search query." }, { status: 400 });
  }

  const results = await retrieveProfileContext(
    supabase,
    user.id,
    parsed.data.profileId,
    parsed.data.query,
    parsed.data.limit ?? 8
  );

  return NextResponse.json({ results });
}
