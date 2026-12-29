import { NextResponse } from "next/server";
import { z } from "zod";
import { getAIAdapter } from "@/lib/ai/registry";
import {
  formatClassifiedKnowledge,
  formatProfileSummaryBlock,
  toRetrievedFromItems,
} from "@/lib/knowledge/retriever";
import {
  getCachedAICredential,
  getCachedProfile,
} from "@/lib/live/context-cache";
import { getAuthenticatedContext } from "@/lib/supabase/server";
import { safeJsonParse } from "@/lib/utils";
import type { AIProfile, KnowledgeItem, ReadinessChecklistItem } from "@/types/domain";

const runSchema = z.object({
  profileId: z.string().uuid(),
  provider: z
    .enum(["openai", "gemini", "anthropic", "nvidia", "openai_compatible"])
    .optional(),
  model: z.string().max(120).optional(),
});

const patchSchema = z.object({
  reportId: z.string().uuid(),
  itemId: z.string().min(1),
  resolved: z.boolean(),
  resolutionNote: z.string().max(2000).optional(),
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
    .from("readiness_reports")
    .select("*")
    .eq("user_id", user.id)
    .eq("profile_id", profileId)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({ report: data });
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
  const parsed = runSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid readiness check request." }, { status: 400 });
  }

  const { profileId, provider, model } = parsed.data;

  let profile: AIProfile | null;
  let items: KnowledgeItem[] | null;
  let docs: Array<{
    id: string;
    file_name: string;
    classification: string;
    status: string;
    chunk_count: number;
  }> | null;
  let credential;

  try {
    const [profRes, itemsRes, docsRes, credRes] = await Promise.all([
      getCachedProfile(supabase, user.id, profileId),
      supabase
        .from("knowledge_items")
        .select("*")
        .eq("user_id", user.id)
        .eq("profile_id", profileId),
      supabase
        .from("knowledge_documents")
        .select("id, file_name, classification, status, chunk_count")
        .eq("user_id", user.id)
        .eq("profile_id", profileId),
      getCachedAICredential(supabase, user.id, provider, model),
    ]);
    profile = profRes;
    items = itemsRes.data as KnowledgeItem[] | null;
    docs = docsRes.data;
    credential = credRes;
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "No AI API key configured." },
      { status: 400 }
    );
  }

  if (!profile) {
    return NextResponse.json({ error: "Profile not found." }, { status: 404 });
  }

  const knowledgeList = (items ?? []) as KnowledgeItem[];
  const unverifiedCount = knowledgeList.filter(
    (i) =>
      i.classification === "awaiting_verification" ||
      i.classification === "assumption" ||
      i.classification === "missing_info"
  ).length;

  const prompt = `Analyze the following AI conversation profile and its knowledge base to verify readiness for a live conversation.
Be honest and strict: NEVER mark a profile as "ready" or give a high score if key context, numbers, objectives, or unverified claims remain unresolved.

PROFILE DETAILS:
${formatProfileSummaryBlock(profile as AIProfile)}

KNOWLEDGE ITEMS:
${formatClassifiedKnowledge(toRetrievedFromItems(knowledgeList))}

UPLOADED DOCUMENTS:
${
  (docs ?? []).length > 0
    ? (docs ?? [])
        .map(
          (d) =>
            `- ${d.file_name} (classification: ${d.classification}, status: ${d.status}, chunks: ${d.chunk_count})`
        )
        .join("\n")
    : "No documents uploaded."
}

Return ONLY valid JSON matching this exact shape (no markdown code fences):
{
  "readiness_score": <integer 0-100>,
  "status": "<incomplete | needs_verification | ready>",
  "summary": "<2-3 sentence honest readiness assessment>",
  "checklist": [
    {
      "id": "<short-unique-slug>",
      "category": "<missing_info | contradiction | unverified_claim | unanswered_question | objection | negotiation | confirmation_needed>",
      "severity": "<high | medium | low>",
      "title": "<concise issue title>",
      "description": "<what is missing, contradictory, unverified, or likely to be challenged>",
      "suggested_action": "<exact action the user should take to resolve this>"
    }
  ]
}`;

  const adapter = getAIAdapter(credential.provider);
  const { text } = await adapter.complete({
    apiKey: credential.apiKey,
    model: credential.model,
    baseUrl: credential.baseUrl,
    messages: [
      {
        role: "system",
        content:
          "You are a strict conversation preparation auditor. Output valid JSON only.",
      },
      { role: "user", content: prompt },
    ],
    temperature: 0.2,
    maxTokens: 1800,
    lowLatency: true,
    timeoutMs: 15_000,
  });

  const jsonMatch = text.match(/\{[\s\S]*\}/);
  const rawResult = safeJsonParse<{
    readiness_score?: number;
    status?: "incomplete" | "needs_verification" | "ready";
    summary?: string;
    checklist?: Array<Omit<ReadinessChecklistItem, "resolved">>;
  }>(jsonMatch ? jsonMatch[0] : text, {});

  let score = Math.max(0, Math.min(100, Math.round(rawResult.readiness_score ?? 35)));
  let status = rawResult.status ?? "incomplete";

  // Enforce honesty guard: cannot claim "ready" if unverified items exist or core fields are empty
  const hasCoreInfo = Boolean(
    profile.conversation_objective.trim() &&
      (profile.user_introduction.trim() || profile.organization_details.trim())
  );
  if (!hasCoreInfo) {
    status = "incomplete";
    score = Math.min(score, 55);
  } else if (unverifiedCount > 0 && status === "ready") {
    status = "needs_verification";
    score = Math.min(score, 80);
  }

  const checklist: ReadinessChecklistItem[] = (rawResult.checklist ?? []).map(
    (item, idx) => ({
      id: item.id || `item-${idx + 1}`,
      category: item.category || "missing_info",
      severity: item.severity || "medium",
      title: item.title || "Review profile item",
      description: item.description || "",
      suggested_action: item.suggested_action || "",
      resolved: false,
    })
  );

  const { data: report, error } = await supabase
    .from("readiness_reports")
    .insert({
      user_id: user.id,
      profile_id: profileId,
      readiness_score: score,
      status,
      summary:
        rawResult.summary ||
        "Readiness review completed. Resolve any high-priority items before going live.",
      checklist,
    })
    .select("*")
    .single();

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({ report }, { status: 201 });
}

export async function PATCH(request: Request) {
  const { supabase, user, configured } = await getAuthenticatedContext();
  if (!configured || !supabase) {
    return NextResponse.json({ error: "Supabase not configured." }, { status: 503 });
  }
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = await request.json().catch(() => null);
  const parsed = patchSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid checklist update." }, { status: 400 });
  }

  const { data: report } = await supabase
    .from("readiness_reports")
    .select("*")
    .eq("id", parsed.data.reportId)
    .eq("user_id", user.id)
    .maybeSingle();

  if (!report) {
    return NextResponse.json({ error: "Report not found." }, { status: 404 });
  }

  const checklist = (report.checklist as ReadinessChecklistItem[]).map((item) =>
    item.id === parsed.data.itemId
      ? {
          ...item,
          resolved: parsed.data.resolved,
          resolution_note: parsed.data.resolutionNote ?? item.resolution_note,
        }
      : item
  );

  const unresolvedHigh = checklist.filter(
    (i) => !i.resolved && i.severity === "high"
  ).length;
  const unresolvedTotal = checklist.filter((i) => !i.resolved).length;
  const resolvedRatio =
    checklist.length > 0
      ? (checklist.length - unresolvedTotal) / checklist.length
      : 1;

  const updatedScore = Math.max(
    report.readiness_score,
    Math.round(50 + resolvedRatio * 50)
  );
  const updatedStatus =
    unresolvedTotal === 0
      ? "ready"
      : unresolvedHigh > 0
        ? "incomplete"
        : "needs_verification";

  const { data: updated, error } = await supabase
    .from("readiness_reports")
    .update({
      checklist,
      readiness_score: unresolvedTotal === 0 ? 100 : Math.min(95, updatedScore),
      status: updatedStatus,
    })
    .eq("id", report.id)
    .select("*")
    .single();

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({ report: updated });
}
