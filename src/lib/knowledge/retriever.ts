import type { SupabaseClient } from "@supabase/supabase-js";
import { getAIAdapter } from "@/lib/ai/registry";
import {
  getCachedEmbeddingCredential,
  getCachedKnowledgeSnapshotSize,
} from "@/lib/live/context-cache";
import type {
  AIProfile,
  KnowledgeClassification,
  KnowledgeItem,
  RetrievedKnowledge,
} from "@/types/domain";

const EMBEDDING_CACHE_TTL_MS = 300_000;
const EMBEDDING_CACHE_MAX = 200;
const queryEmbeddingCache = new Map<
  string,
  { vector: number[]; expiresAt: number }
>();

export async function generateEmbeddingIfAvailable(
  supabase: SupabaseClient,
  userId: string,
  text: string
): Promise<number[] | null> {
  const normalized = text.trim().toLowerCase().slice(0, 500);
  if (!normalized) return null;

  try {
    const cred = await getCachedEmbeddingCredential(supabase, userId);
    if (!cred) return null;

    const cacheKey = `${cred.provider}:${normalized}`;
    const cached = queryEmbeddingCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.vector;
    }

    const adapter = getAIAdapter(cred.provider);
    if (!adapter.generateEmbedding) return null;

    const vector = await adapter.generateEmbedding({
      apiKey: cred.apiKey,
      text: normalized,
      signal: AbortSignal.timeout(1200),
    });

    if (queryEmbeddingCache.size >= EMBEDDING_CACHE_MAX) {
      const oldestKey = queryEmbeddingCache.keys().next().value;
      if (oldestKey) queryEmbeddingCache.delete(oldestKey);
    }
    queryEmbeddingCache.set(cacheKey, {
      vector,
      expiresAt: Date.now() + EMBEDDING_CACHE_TTL_MS,
    });
    return vector;
  } catch {
    return null;
  }
}

export async function retrieveProfileContext(
  supabase: SupabaseClient,
  userId: string,
  profileId: string,
  queryText: string,
  matchCount = 8
): Promise<RetrievedKnowledge[]> {
  // Fast short-circuit if warm snapshot proves profile has 0 knowledge items/chunks
  const cachedSize = getCachedKnowledgeSnapshotSize(userId, profileId);
  if (cachedSize === 0) {
    return [];
  }

  const queryEmbedding = queryText.trim()
    ? await generateEmbeddingIfAvailable(supabase, userId, queryText)
    : null;

  const { data, error } = await supabase.rpc("match_profile_knowledge", {
    p_profile_id: profileId,
    p_query_text: queryText.slice(0, 500),
    p_query_embedding: queryEmbedding,
    p_match_count: matchCount,
  });

  if (!error && Array.isArray(data) && data.length > 0) {
    return data.map((row) => ({
      source_id: String(row.source_id),
      source_kind: row.source_kind as "item" | "document_chunk",
      title: String(row.title),
      classification: row.classification as KnowledgeClassification,
      content: String(row.content),
      score: Number(row.score ?? 0),
    }));
  }

  // Fallback lexical lookup strictly scoped to profileId if RPC returned no matches
  const { data: items } = await supabase
    .from("knowledge_items")
    .select("id, title, classification, content")
    .eq("user_id", userId)
    .eq("profile_id", profileId)
    .limit(matchCount);

  return (items ?? []).map((item) => ({
    source_id: item.id,
    source_kind: "item",
    title: item.title,
    classification: item.classification as KnowledgeClassification,
    content: item.content,
    score: 0.1,
  }));
}

export function formatProfileSummaryBlock(profile: AIProfile): string {
  const fields: Array<[string, string]> = [
    ["Profile Name", profile.name],
    ["Objective", profile.conversation_objective],
    ["User Introduction", profile.user_introduction],
    ["Organization", profile.organization_name],
    ["User Role", profile.user_role],
    ["Organization Details", profile.organization_details],
    ["Mission & Vision", profile.mission_vision],
    ["Products / Services", profile.products_services],
    ["Events & Achievements", profile.events_achievements],
    ["Audience Info", profile.audience_info],
    ["Previous Activities", profile.previous_activities],
    ["Current Projects", profile.current_projects],
    ["Expected Discussion Topics", profile.expected_topics],
    ["Desired Outcomes", profile.desired_outcomes],
    ["Important Points to Communicate", profile.important_points],
    ["Anticipated Questions", profile.anticipated_questions],
    ["Questions User Wants to Ask", profile.user_questions],
    ["Negotiation Requirements", profile.negotiation_requirements],
    ["Budget & Partnership Details", profile.budget_partnership_details],
    ["Custom Instructions", profile.custom_instructions],
  ];

  const populated = fields
    .filter(([, val]) => Boolean(val && val.trim()))
    .map(([label, val]) => `- **${label}**: ${val.trim()}`);

  return populated.length > 0
    ? populated.join("\n")
    : "No detailed profile background fields have been filled in yet.";
}

export function formatClassifiedKnowledge(
  items: Array<Pick<RetrievedKnowledge, "title" | "classification" | "content">>
): string {
  if (items.length === 0) {
    return "No profile knowledge entries or document excerpts retrieved for this query.";
  }

  const groups: Record<KnowledgeClassification, string[]> = {
    confirmed_fact: [],
    approved_template: [],
    awaiting_verification: [],
    assumption: [],
    missing_info: [],
    hypothetical_example: [],
  };

  for (const item of items) {
    const line = `[${item.title}]: ${item.content}`;
    const bucket = groups[item.classification] ?? groups.awaiting_verification;
    bucket.push(line);
  }

  const sections: string[] = [];
  if (groups.confirmed_fact.length) {
    sections.push(`### CONFIRMED FACTS (Verified — Safe to state directly)\n${groups.confirmed_fact.join("\n\n")}`);
  }
  if (groups.approved_template.length) {
    sections.push(`### APPROVED RESPONSE TEMPLATES (Preferred phrasing)\n${groups.approved_template.join("\n\n")}`);
  }
  if (groups.awaiting_verification.length) {
    sections.push(
      `### AWAITING VERIFICATION (Do NOT present as confirmed facts; hedge or suggest verifying)\n${groups.awaiting_verification.join("\n\n")}`
    );
  }
  if (groups.assumption.length) {
    sections.push(
      `### ASSUMPTIONS (Unconfirmed working assumptions — never state as fact)\n${groups.assumption.join("\n\n")}`
    );
  }
  if (groups.hypothetical_example.length) {
    sections.push(
      `### HYPOTHETICAL EXAMPLES (Illustrative ONLY — NEVER claim these are real numbers or events)\n${groups.hypothetical_example.join("\n\n")}`
    );
  }
  if (groups.missing_info.length) {
    sections.push(
      `### KNOWN MISSING INFORMATION (Be transparent if asked about these)\n${groups.missing_info.join("\n\n")}`
    );
  }

  return sections.join("\n\n");
}

export function buildCommunicationStyleRules(profile: AIProfile): string {
  return [
    `Preferred Language: ${profile.preferred_language || "English"}`,
    `English Complexity: ${profile.english_complexity}`,
    `Formality Level: ${profile.formality_level}`,
    `Response Length: ${profile.response_length}`,
    `Tone: ${profile.professional_tone}`,
    `Speaking Style: ${profile.speaking_style}`,
  ].join(" | ");
}

export const TRUTHFULNESS_CORE_DIRECTIVE = `STRICT TRUTHFULNESS & COPILOT RULES:
1. You are the user's real-time communication copilot, NOT an automated persona pretending to be the user.
2. NEVER invent or fabricate community member counts, event registrations, financial figures, sponsor agreements, partnerships, achievements, product capabilities, personal experiences, or binding promises.
3. Strictly distinguish CONFIRMED FACTS from AWAITING VERIFICATION, ASSUMPTIONS, and HYPOTHETICAL EXAMPLES. Never present a hypothetical example or unverified item as real data.
4. If specific information is missing or unconfirmed, recommend an honest, natural response such as: "I would like to confirm that exact figure before giving you a final answer."
5. Write in genuine, clear, natural spoken English that the user can comfortably say aloud—no robotic AI clichés, no fluff, no generic marketing hype.`;

export function toRetrievedFromItems(items: KnowledgeItem[]): RetrievedKnowledge[] {
  return items.map((item) => ({
    source_id: item.id,
    source_kind: "item",
    title: item.title,
    classification: item.classification,
    content: item.content,
    score: 1,
  }));
}
