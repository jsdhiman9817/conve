import type { SupabaseClient } from "@supabase/supabase-js";
import type {
  ResolvedAICredential,
  ResolvedSTTCredential,
} from "@/lib/services/api-config";
import {
  resolveAICredential,
  resolveEmbeddingCredential,
  resolveSTTCredential,
} from "@/lib/services/api-config";
import type {
  AIProfile,
  AIProviderId,
  KnowledgeClassification,
  MockSession,
  RetrievedKnowledge,
  STTProviderId,
} from "@/types/domain";

interface CachedEntry<T> {
  value: T;
  expiresAt: number;
}

const PROFILE_TTL_MS = 300_000;
const CREDENTIAL_TTL_MS = 300_000;
const KNOWLEDGE_TTL_MS = 300_000;

const profileCache = new Map<string, CachedEntry<AIProfile>>();
const credentialCache = new Map<string, CachedEntry<ResolvedAICredential>>();
const sttCredentialCache = new Map<string, CachedEntry<ResolvedSTTCredential>>();
const embeddingCredentialCache = new Map<
  string,
  CachedEntry<{ provider: "openai" | "gemini"; apiKey: string } | null>
>();
const mockSessionCache = new Map<string, CachedEntry<MockSession>>();
const knowledgeSnapshotCache = new Map<
  string,
  CachedEntry<
    Array<{
      source_id: string;
      source_kind: "item" | "document_chunk";
      title: string;
      classification: KnowledgeClassification;
      content: string;
      tokens: Set<string>;
    }>
  >
>();

function getFresh<T>(map: Map<string, CachedEntry<T>>, key: string): T | null {
  const entry = map.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    map.delete(key);
    return null;
  }
  return entry.value;
}

export function invalidateProfileCaches(userId: string, profileId?: string) {
  if (profileId) {
    profileCache.delete(`${userId}:${profileId}`);
    knowledgeSnapshotCache.delete(`${userId}:${profileId}`);
  } else {
    for (const k of profileCache.keys()) {
      if (k.startsWith(`${userId}:`)) profileCache.delete(k);
    }
    for (const k of knowledgeSnapshotCache.keys()) {
      if (k.startsWith(`${userId}:`)) knowledgeSnapshotCache.delete(k);
    }
  }
}

export function invalidateCredentialCache(userId: string) {
  for (const k of credentialCache.keys()) {
    if (k.startsWith(`${userId}:`)) credentialCache.delete(k);
  }
  for (const k of sttCredentialCache.keys()) {
    if (k.startsWith(`${userId}:`)) sttCredentialCache.delete(k);
  }
  embeddingCredentialCache.delete(userId);
}

export function setCachedMockSession(userId: string, session: MockSession) {
  mockSessionCache.set(`${userId}:${session.id}`, {
    value: session,
    expiresAt: Date.now() + PROFILE_TTL_MS,
  });
}

export async function getCachedMockSession(
  supabase: SupabaseClient,
  userId: string,
  sessionId: string
): Promise<MockSession | null> {
  const cacheKey = `${userId}:${sessionId}`;
  const cached = getFresh(mockSessionCache, cacheKey);
  if (cached) return cached;

  const { data } = await supabase
    .from("mock_sessions")
    .select("*")
    .eq("id", sessionId)
    .eq("user_id", userId)
    .maybeSingle();

  if (!data) return null;
  const session = data as MockSession;
  setCachedMockSession(userId, session);
  return session;
}

export async function getCachedProfile(
  supabase: SupabaseClient,
  userId: string,
  profileId: string
): Promise<AIProfile | null> {
  const cacheKey = `${userId}:${profileId}`;
  const cached = getFresh(profileCache, cacheKey);
  if (cached) return cached;

  const { data } = await supabase
    .from("ai_profiles")
    .select("*")
    .eq("id", profileId)
    .eq("user_id", userId)
    .maybeSingle();

  if (!data) return null;
  profileCache.set(cacheKey, {
    value: data as AIProfile,
    expiresAt: Date.now() + PROFILE_TTL_MS,
  });
  return data as AIProfile;
}

export async function getCachedAICredential(
  supabase: SupabaseClient,
  userId: string,
  provider?: AIProviderId | null,
  model?: string | null
): Promise<ResolvedAICredential> {
  const cacheKey = `${userId}:${provider || "auto"}:${model || "default"}`;
  const cached = getFresh(credentialCache, cacheKey);
  if (cached) return cached;

  const resolved = await resolveAICredential(supabase, userId, provider, model);
  credentialCache.set(cacheKey, {
    value: resolved,
    expiresAt: Date.now() + CREDENTIAL_TTL_MS,
  });
  return resolved;
}

export async function getCachedSTTCredential(
  supabase: SupabaseClient,
  userId: string,
  provider: STTProviderId
): Promise<ResolvedSTTCredential> {
  const cacheKey = `${userId}:${provider}`;
  const cached = getFresh(sttCredentialCache, cacheKey);
  if (cached) return cached;

  const resolved = await resolveSTTCredential(supabase, userId, provider);
  sttCredentialCache.set(cacheKey, {
    value: resolved,
    expiresAt: Date.now() + CREDENTIAL_TTL_MS,
  });
  return resolved;
}

export async function getCachedEmbeddingCredential(
  supabase: SupabaseClient,
  userId: string
): Promise<{ provider: "openai" | "gemini"; apiKey: string } | null> {
  const entry = embeddingCredentialCache.get(userId);
  if (entry && entry.expiresAt > Date.now()) {
    return entry.value;
  }
  const resolved = await resolveEmbeddingCredential(supabase, userId);
  embeddingCredentialCache.set(userId, {
    value: resolved,
    expiresAt: Date.now() + CREDENTIAL_TTL_MS,
  });
  return resolved;
}

export function getCachedKnowledgeSnapshotSize(
  userId: string,
  profileId: string
): number | null {
  const snapshot = getFresh(knowledgeSnapshotCache, `${userId}:${profileId}`);
  return snapshot ? snapshot.length : null;
}

export async function warmProfileLiveContext(
  supabase: SupabaseClient,
  userId: string,
  profileId: string,
  provider?: AIProviderId | null,
  model?: string | null
): Promise<void> {
  await Promise.all([
    getCachedProfile(supabase, userId, profileId).catch(() => null),
    getCachedAICredential(supabase, userId, provider, model).catch(() => null),
    retrieveFastLiveKnowledge(supabase, userId, profileId, "", 1).catch(() => []),
  ]);
}

const TOKEN_STOPWORDS = new Set([
  "the",
  "a",
  "an",
  "is",
  "are",
  "to",
  "of",
  "in",
  "on",
  "for",
  "and",
  "or",
  "with",
  "that",
  "this",
  "you",
  "we",
  "what",
  "how",
  "can",
  "tell",
  "about",
]);

function extractSearchTokens(text: string): Set<string> {
  return new Set(
    text
      .toLowerCase()
      .replace(/[^\w\s]/g, " ")
      .split(/\s+/)
      .filter((w) => w.length > 2 && !TOKEN_STOPWORDS.has(w))
  );
}

/**
 * Fast cached profile knowledge retrieval for live conversations (< 5ms on warm cache).
 * Eliminates blocking remote embedding API calls during live speech streaming.
 */
export async function retrieveFastLiveKnowledge(
  supabase: SupabaseClient,
  userId: string,
  profileId: string,
  queryText: string,
  limit = 5
): Promise<RetrievedKnowledge[]> {
  const cacheKey = `${userId}:${profileId}`;
  let snapshot = getFresh(knowledgeSnapshotCache, cacheKey);

  if (!snapshot) {
    const [{ data: items }, { data: chunks }] = await Promise.all([
      supabase
        .from("knowledge_items")
        .select("id, title, classification, content")
        .eq("user_id", userId)
        .eq("profile_id", profileId),
      supabase
        .from("knowledge_chunks")
        .select(
          "id, chunk_index, content, knowledge_documents!inner(file_name, classification, status)"
        )
        .eq("user_id", userId)
        .eq("profile_id", profileId)
        .eq("knowledge_documents.status", "ready")
        .limit(120),
    ]);

    snapshot = [
      ...(items ?? []).map((item) => ({
        source_id: String(item.id),
        source_kind: "item" as const,
        title: String(item.title),
        classification: item.classification as KnowledgeClassification,
        content: String(item.content),
        tokens: extractSearchTokens(`${item.title} ${item.content}`),
      })),
      ...(chunks ?? []).map((chunk) => {
        const docMeta = chunk.knowledge_documents as unknown as {
          file_name?: string;
          classification?: KnowledgeClassification;
        };
        const title = `${docMeta?.file_name || "Document"} (Part ${
          Number(chunk.chunk_index) + 1
        })`;
        return {
          source_id: String(chunk.id),
          source_kind: "document_chunk" as const,
          title,
          classification:
            docMeta?.classification ?? ("confirmed_fact" as KnowledgeClassification),
          content: String(chunk.content),
          tokens: extractSearchTokens(`${title} ${chunk.content}`),
        };
      }),
    ];

    knowledgeSnapshotCache.set(cacheKey, {
      value: snapshot,
      expiresAt: Date.now() + KNOWLEDGE_TTL_MS,
    });
  }

  if (snapshot.length === 0) return [];

  const lowerQuery = queryText.toLowerCase();
  const isIntroQuery =
    /\b(yourself|about you|introduce|who are you|background|bio)\b/.test(
      lowerQuery
    );
  const expandedQuery = isIntroQuery
    ? `${queryText} intro introduction bio summary about profile role experience skills resume background`
    : queryText;

  const queryTokens = extractSearchTokens(expandedQuery);

  const scored = snapshot
    .map((entry) => {
      let overlap = 0;
      const lowerTitle = entry.title.toLowerCase();
      for (const q of queryTokens) {
        if (entry.tokens.has(q)) {
          overlap += lowerTitle.includes(q) ? 1.5 : 1;
        }
      }
      const baseScore =
        queryTokens.size > 0 ? overlap / Math.sqrt(queryTokens.size) : 0.1;
      const verificationBoost =
        entry.classification === "confirmed_fact" ||
        entry.classification === "approved_template"
          ? 0.08
          : 0;
      return {
        source_id: entry.source_id,
        source_kind: entry.source_kind,
        title: entry.title,
        classification: entry.classification,
        content: entry.content,
        overlap,
        score: baseScore + verificationBoost,
      };
    })
    .filter((entry) => {
      // Never inject unrelated 0-overlap document chunks that hijack personal/general questions
      if (queryTokens.size > 0 && entry.source_kind === "document_chunk" && entry.overlap === 0) {
        return false;
      }
      return entry.overlap > 0 || queryTokens.size === 0 || entry.source_kind === "item";
    });

  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, limit).map((entry) => ({
    source_id: entry.source_id,
    source_kind: entry.source_kind,
    title: entry.title,
    classification: entry.classification,
    content: entry.content,
    score: entry.score,
  }));
}

/**
 * Compact profile summary for low-latency live requests (~60% fewer prompt tokens
 * than sending all 20 profile textareas unconditionally, while preserving core bio & offering context).
 */
export function buildCompactLiveProfileBlock(profile: AIProfile): string {
  const essential: Array<[string, string]> = [
    ["Profile", profile.name],
    ["Role", [profile.user_role, profile.organization_name].filter(Boolean).join(" at ")],
    ["Objective", profile.conversation_objective],
    ["Intro", profile.user_introduction],
    ["Summary", profile.description],
    ["Organization", profile.organization_details],
    ["Offering", profile.products_services],
    ["Projects / Experience", [profile.current_projects, profile.previous_activities || profile.events_achievements].filter(Boolean).join(" | ")],
    ["Important Points", profile.important_points],
    ["Negotiation / Budget", profile.budget_partnership_details || profile.negotiation_requirements],
    ["Custom Rules", profile.custom_instructions],
  ];

  return essential
    .filter(([, val]) => Boolean(val && val.trim()))
    .map(([k, v]) => `- ${k}: ${v.trim().slice(0, 320)}`)
    .join("\n");
}
