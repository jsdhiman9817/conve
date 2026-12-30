import type { SupabaseClient } from "@supabase/supabase-js";
import { selectFastDraftModel } from "@/lib/ai/auto-setup";
import { getAIAdapter } from "@/lib/ai/registry";
import { detectQuestionCategory } from "@/lib/live/filler-phrases";
import type {
  ResolvedAICredential,
  ResolvedSTTCredential,
} from "@/lib/services/api-config";
import {
  resolveAICredential,
  resolveAICredentialCandidates,
  resolveEmbeddingCredential,
  resolveSTTCredential,
} from "@/lib/services/api-config";
import { safeJsonParse } from "@/lib/utils";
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

export interface PrewarmedAnswers {
  preferredLanguage: string;
  intro?: string;
  org?: string;
  factsUsed: Array<
    Pick<
      RetrievedKnowledge,
      "source_id" | "title" | "classification" | "source_kind"
    >
  >;
}

const PROFILE_TTL_MS = 300_000;
const CREDENTIAL_TTL_MS = 300_000;
const KNOWLEDGE_TTL_MS = 300_000;

const profileCache = new Map<string, CachedEntry<AIProfile>>();
const credentialCache = new Map<string, CachedEntry<ResolvedAICredential>>();
const credentialListCache = new Map<string, CachedEntry<ResolvedAICredential[]>>();
const providerCooldownMap = new Map<string, number>();
const CREDENTIAL_COOLDOWN_MS = 60_000;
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
      item_type?: string;
      title: string;
      classification: KnowledgeClassification;
      content: string;
      tokens: Set<string>;
      titleTokens: Set<string>;
    }>
  >
>();
const prewarmedAnswerCache = new Map<string, CachedEntry<PrewarmedAnswers>>();
const prewarmInFlight = new Set<string>();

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
    prewarmedAnswerCache.delete(`${userId}:${profileId}`);
  } else {
    for (const k of profileCache.keys()) {
      if (k.startsWith(`${userId}:`)) profileCache.delete(k);
    }
    for (const k of knowledgeSnapshotCache.keys()) {
      if (k.startsWith(`${userId}:`)) knowledgeSnapshotCache.delete(k);
    }
    for (const k of prewarmedAnswerCache.keys()) {
      if (k.startsWith(`${userId}:`)) prewarmedAnswerCache.delete(k);
    }
  }
}

export function invalidateCredentialCache(userId: string) {
  for (const k of credentialCache.keys()) {
    if (k.startsWith(`${userId}:`)) credentialCache.delete(k);
  }
  for (const k of credentialListCache.keys()) {
    if (k.startsWith(`${userId}:`)) credentialListCache.delete(k);
  }
  for (const k of providerCooldownMap.keys()) {
    if (k.startsWith(`${userId}:`)) providerCooldownMap.delete(k);
  }
  for (const k of sttCredentialCache.keys()) {
    if (k.startsWith(`${userId}:`)) sttCredentialCache.delete(k);
  }
  for (const k of prewarmedAnswerCache.keys()) {
    if (k.startsWith(`${userId}:`)) prewarmedAnswerCache.delete(k);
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

function cooldownKey(
  userId: string,
  provider: string,
  baseUrl?: string | null
): string {
  return `${userId}:${provider}:${baseUrl || "default"}`;
}

export function markCredentialCooldown(
  userId: string,
  provider: string,
  baseUrl?: string | null,
  durationMs = CREDENTIAL_COOLDOWN_MS
) {
  providerCooldownMap.set(
    cooldownKey(userId, provider, baseUrl),
    Date.now() + durationMs
  );
}

export function clearCredentialCooldown(
  userId: string,
  provider: string,
  baseUrl?: string | null
) {
  providerCooldownMap.delete(cooldownKey(userId, provider, baseUrl));
}

export function getHealthyOrderedCredentials(
  userId: string,
  candidates: ResolvedAICredential[]
): ResolvedAICredential[] {
  const now = Date.now();
  const healthy: ResolvedAICredential[] = [];
  const cooling: ResolvedAICredential[] = [];

  for (const c of candidates) {
    const exp = providerCooldownMap.get(cooldownKey(userId, c.provider, c.baseUrl));
    if (exp && exp > now) {
      cooling.push(c);
    } else {
      if (exp) providerCooldownMap.delete(cooldownKey(userId, c.provider, c.baseUrl));
      healthy.push(c);
    }
  }

  return [...healthy, ...cooling];
}

export async function getCachedAICredentialCandidates(
  supabase: SupabaseClient,
  userId: string,
  provider?: AIProviderId | null,
  model?: string | null
): Promise<ResolvedAICredential[]> {
  const cacheKey = `${userId}:${provider || "auto"}:${model || "default"}`;
  let list = getFresh(credentialListCache, cacheKey);

  if (!list) {
    list = await resolveAICredentialCandidates(supabase, userId, provider, model);
    credentialListCache.set(cacheKey, {
      value: list,
      expiresAt: Date.now() + CREDENTIAL_TTL_MS,
    });
  }

  return getHealthyOrderedCredentials(userId, list);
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

async function prewarmProfileAnswersInBackground(
  userId: string,
  profile: AIProfile,
  credential: ResolvedAICredential,
  facts: RetrievedKnowledge[]
): Promise<void> {
  const cacheKey = `${userId}:${profile.id}`;
  if (getFresh(prewarmedAnswerCache, cacheKey) || prewarmInFlight.has(cacheKey)) {
    return;
  }
  const compactProfile = buildCompactLiveProfileBlock(profile);
  if (!compactProfile.trim()) return;

  prewarmInFlight.add(cacheKey);
  try {
    const adapter = getAIAdapter(credential.provider);
    const fastModel = selectFastDraftModel(
      credential.provider,
      credential.model,
      credential.baseUrl
    );
    const confirmedFacts = facts
      .filter(
        (f) =>
          f.classification === "confirmed_fact" ||
          f.classification === "approved_template"
      )
      .slice(0, 4);

    const factsText = confirmedFacts
      .map((f) => `- ${f.title}: ${f.content.slice(0, 220)}`)
      .join("\n");

    const { text } = await adapter.complete({
      apiKey: credential.apiKey,
      model: fastModel,
      baseUrl: credential.baseUrl,
      messages: [
        {
          role: "system",
          content:
            "Generate concise, natural first-person spoken responses grounded strictly in PROFILE and CONFIRMED FACTS. Never invent numbers or facts. Output valid JSON only.",
        },
        {
          role: "user",
          content: `PROFILE:\n${compactProfile}\n${factsText ? `\nCONFIRMED FACTS:\n${factsText}` : ""}\n\nReturn ONLY JSON:\n{"intro":"<2-sentence natural spoken answer to 'Tell me about yourself' in ${profile.preferred_language || "English"}>","org":"<2-sentence natural spoken answer to 'What does your organization/project do?' in ${profile.preferred_language || "English"}>"}`,
        },
      ],
      temperature: 0.25,
      maxTokens: 280,
      lowLatency: true,
      timeoutMs: 8000,
      maxRetries: 0,
    });

    const match = text.match(/\{[\s\S]*\}/);
    const parsed = safeJsonParse<{ intro?: string; org?: string }>(
      match ? match[0] : text,
      {}
    );
    if (parsed.intro?.trim() || parsed.org?.trim()) {
      prewarmedAnswerCache.set(cacheKey, {
        value: {
          preferredLanguage: profile.preferred_language || "English",
          intro: parsed.intro?.trim() || undefined,
          org: parsed.org?.trim() || undefined,
          factsUsed: confirmedFacts.map((f) => ({
            source_id: f.source_id,
            title: f.title,
            classification: f.classification,
            source_kind: f.source_kind,
          })),
        },
        expiresAt: Date.now() + KNOWLEDGE_TTL_MS,
      });
    }
  } catch {
    // Non-critical optimization: live respond falls back to streaming AI cleanly
  } finally {
    prewarmInFlight.delete(cacheKey);
  }
}

export async function warmProfileLiveContext(
  supabase: SupabaseClient,
  userId: string,
  profileId: string,
  provider?: AIProviderId | null,
  model?: string | null
): Promise<void> {
  const [profile, credential, facts] = await Promise.all([
    getCachedProfile(supabase, userId, profileId).catch(() => null),
    getCachedAICredential(supabase, userId, provider, model).catch(() => null),
    retrieveFastLiveKnowledge(supabase, userId, profileId, "", 4).catch(() => []),
  ]);

  if (profile && credential) {
    void prewarmProfileAnswersInBackground(userId, profile, credential, facts);
  }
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
        .select("id, item_type, title, classification, content")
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
        item_type: (item as { item_type?: string }).item_type,
        title: String(item.title),
        classification: item.classification as KnowledgeClassification,
        content: String(item.content),
        tokens: extractSearchTokens(`${item.title} ${item.content}`),
        titleTokens: extractSearchTokens(String(item.title)),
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
          titleTokens: extractSearchTokens(title),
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

const SPECIFIC_TOPIC_EXCLUSIONS =
  /\b(budget|price|pricing|cost|salary|stipend|deliverable|discount|roi|weakness|conflict|challenge|architecture|stack|timeline|deadline)\b/i;

export function setPrewarmedAnswers(
  userId: string,
  profileId: string,
  answers: PrewarmedAnswers
): void {
  prewarmedAnswerCache.set(`${userId}:${profileId}`, {
    value: answers,
    expiresAt: Date.now() + KNOWLEDGE_TTL_MS,
  });
}

/**
 * Matches an incoming live question against pre-warmed intro/org answers
 * and approved FAQ/template entries for near-instant (< 15ms) responses.
 */
export function matchPrewarmedLiveResponse(params: {
  userId: string;
  profile: AIProfile;
  utterance: string;
  rewriteMode?: string;
  responseLanguage?: string;
}): {
  text: string;
  factsUsed: Array<
    Pick<
      RetrievedKnowledge,
      "source_id" | "title" | "classification" | "source_kind"
    >
  >;
} | null {
  if (params.rewriteMode && params.rewriteMode !== "default") {
    return null;
  }

  const clean = params.utterance.trim();
  const words = clean.split(/\s+/).filter(Boolean);
  if (words.length < 2 || words.length > 16) {
    return null;
  }

  const targetLang = (
    params.responseLanguage ||
    params.profile.preferred_language ||
    "English"
  ).toLowerCase();
  const cacheKey = `${params.userId}:${params.profile.id}`;
  const prewarmed = getFresh(prewarmedAnswerCache, cacheKey);

  // 1. Check approved FAQ / approved_answer / approved_template items in snapshot
  const snapshot = getFresh(knowledgeSnapshotCache, cacheKey);
  if (snapshot && snapshot.length > 0) {
    const queryTokens = extractSearchTokens(clean);
    if (queryTokens.size >= 2) {
      let bestMatch: {
        entry: (typeof snapshot)[number];
        score: number;
      } | null = null;

      for (const entry of snapshot) {
        const isDirectFaq =
          entry.source_kind === "item" &&
          (entry.item_type === "faq" ||
            entry.item_type === "approved_answer" ||
            entry.classification === "approved_template") &&
          entry.titleTokens.size >= 2;
        if (!isDirectFaq) continue;

        let matched = 0;
        for (const t of entry.titleTokens) {
          if (queryTokens.has(t)) matched++;
        }
        const coverage = matched / entry.titleTokens.size;
        if (matched >= 2 && coverage >= 0.7) {
          if (!bestMatch || coverage > bestMatch.score) {
            bestMatch = { entry, score: coverage };
          }
        }
      }

      if (bestMatch) {
        return {
          text: bestMatch.entry.content.trim(),
          factsUsed: [
            {
              source_id: bestMatch.entry.source_id,
              title: bestMatch.entry.title,
              classification: bestMatch.entry.classification,
              source_kind: bestMatch.entry.source_kind,
            },
          ],
        };
      }
    }
  }

  if (SPECIFIC_TOPIC_EXCLUSIONS.test(clean)) {
    return null;
  }

  const matchesLanguage =
    !prewarmed ||
    prewarmed.preferredLanguage.toLowerCase() === targetLang;

  // 2. Match personal introduction question
  if (detectQuestionCategory(clean) === "introduction") {
    if (matchesLanguage && prewarmed?.intro) {
      return { text: prewarmed.intro, factsUsed: prewarmed.factsUsed };
    }
    const directIntro = params.profile.user_introduction?.trim();
    if (
      directIntro &&
      directIntro.length >= 25 &&
      (params.profile.preferred_language || "English").toLowerCase() === targetLang
    ) {
      return { text: directIntro, factsUsed: [] };
    }
  }

  // 3. Match organization / company overview question
  if (
    matchesLanguage &&
    prewarmed?.org &&
    /\b(what does|what do you do|about your (company|organization|org|startup|community|product)|explain your (company|organization|product))\b/i.test(
      clean
    )
  ) {
    return { text: prewarmed.org, factsUsed: prewarmed.factsUsed };
  }

  return null;
}
