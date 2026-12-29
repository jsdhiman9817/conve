import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  buildCompactLiveProfileBlock,
  invalidateProfileCaches,
  matchPrewarmedLiveResponse,
  retrieveFastLiveKnowledge,
  setPrewarmedAnswers,
} from "@/lib/live/context-cache";
import { formatProfileSummaryBlock } from "@/lib/knowledge/retriever";
import type { AIProfile } from "@/types/domain";

function makeMockSupabase(delayMs: number) {
  const sampleItems = Array.from({ length: 20 }, (_, idx) => ({
    id: `item-${idx}`,
    title: idx === 4 ? "Title Sponsor Deliverables" : `Fact ${idx}`,
    classification: "confirmed_fact",
    content:
      idx === 4
        ? "Title sponsors receive main-stage branding, booth space, and 350+ developer reach."
        : "General background information about community activities.",
  }));

  return {
    from: (table: string) => ({
      select: () => ({
        eq: () => ({
          eq: () => {
            if (table === "knowledge_items") {
              return new Promise((resolve) =>
                setTimeout(() => resolve({ data: sampleItems, error: null }), delayMs)
              );
            }
            return {
              eq: () => ({
                limit: () =>
                  new Promise((resolve) =>
                    setTimeout(() => resolve({ data: [], error: null }), delayMs)
                  ),
              }),
            };
          },
        }),
      }),
    }),
  } as unknown as SupabaseClient;
}

const SAMPLE_PROFILE: AIProfile = {
  id: "prof-1",
  user_id: "user-1",
  name: "Ergons Sponsorship",
  description: "Sponsorship assistant",
  conversation_objective: "Explain sponsorship tiers clearly.",
  user_introduction: "Hi, I lead partnerships at Ergons.",
  organization_name: "Ergons",
  user_role: "Partnerships Lead",
  organization_details: "Developer community hosting technical summits. ".repeat(12),
  mission_vision: "Empower builders. ".repeat(10),
  products_services: "Annual Tech Summit and workshops.",
  events_achievements: "Hosted 12 meetups with verified attendance.",
  audience_info: "Students and engineers.",
  previous_activities: "Hackathons and speaker sessions. ".repeat(10),
  current_projects: "2026 Developer Conference.",
  expected_topics: "ROI, tiers, audience.",
  desired_outcomes: "Schedule follow-up.",
  important_points: "Confirm final tier pricing.",
  anticipated_questions: "What is your attendee count?",
  user_questions: "What are your marketing goals?",
  negotiation_requirements: "Minimum lead time 3 weeks.",
  budget_partnership_details: "Confirmed tiers start at $2,500.",
  preferred_language: "English",
  english_complexity: "clear_natural",
  formality_level: "professional",
  response_length: "concise",
  professional_tone: "warm_confident",
  speaking_style: "natural_spoken",
  custom_instructions: "Be concise and truthful.",
  is_archived: false,
  last_used_at: null,
  created_at: "",
  updated_at: "",
};

describe("Live Pipeline Latency Benchmarks", () => {
  it("measures cold vs cached context retrieval and compact prompt reduction", async () => {
    invalidateProfileCaches("user-1", "prof-1");
    const mockDb = makeMockSupabase(80); // Simulate 80ms DB RTT

    const coldStart = performance.now();
    const coldResults = await retrieveFastLiveKnowledge(
      mockDb,
      "user-1",
      "prof-1",
      "What deliverables do title sponsors receive?",
      5
    );
    const coldMs = performance.now() - coldStart;

    const warmStart = performance.now();
    const warmResults = await retrieveFastLiveKnowledge(
      mockDb,
      "user-1",
      "prof-1",
      "What deliverables do title sponsors receive?",
      5
    );
    const warmMs = performance.now() - warmStart;

    const fullPromptChars = formatProfileSummaryBlock(SAMPLE_PROFILE).length;
    const compactPromptChars = buildCompactLiveProfileBlock(SAMPLE_PROFILE).length;

    console.info(
      `[BENCHMARK] coldRetrieval=${coldMs.toFixed(2)}ms warmRetrieval=${warmMs.toFixed(
        2
      )}ms fullProfileChars=${fullPromptChars} compactProfileChars=${compactPromptChars}`
    );

    expect(coldResults[0].title).toBe("Title Sponsor Deliverables");
    expect(warmResults[0].title).toBe("Title Sponsor Deliverables");
    expect(coldMs).toBeGreaterThanOrEqual(70);
    expect(warmMs).toBeLessThan(10);
    expect(compactPromptChars).toBeLessThan(fullPromptChars);
  });

  it("short-circuits retrieveProfileContext in < 5ms when warm profile snapshot is empty", async () => {
    const { retrieveProfileContext } = await import("@/lib/knowledge/retriever");
    invalidateProfileCaches("user-empty", "prof-empty");
    const emptyDb = {
      from: () => ({
        select: () => ({
          eq: () => ({
            eq: () => ({
              then: undefined,
              data: [],
              error: null,
              eq: () => ({
                limit: async () => ({ data: [], error: null }),
              }),
            }),
          }),
        }),
      }),
      rpc: () => {
        throw new Error("RPC should not be called when warm snapshot is empty");
      },
    } as unknown as SupabaseClient;

    // Seed warm empty snapshot via retrieveFastLiveKnowledge
    const emptyFastDb = {
      from: (table: string) => ({
        select: () => ({
          eq: () => ({
            eq: () =>
              table === "knowledge_items"
                ? Promise.resolve({ data: [], error: null })
                : {
                    eq: () => ({
                      limit: () => Promise.resolve({ data: [], error: null }),
                    }),
                  },
          }),
        }),
      }),
    } as unknown as SupabaseClient;

    await retrieveFastLiveKnowledge(emptyFastDb, "user-empty", "prof-empty", "", 1);
    const start = performance.now();
    const res = await retrieveProfileContext(
      emptyDb,
      "user-empty",
      "prof-empty",
      "What is the pricing?",
      5
    );
    const elapsedMs = performance.now() - start;
    expect(res).toEqual([]);
    expect(elapsedMs).toBeLessThan(5);
  });

  it("excludes unrelated 0-overlap document chunks on intro questions", async () => {
    invalidateProfileCaches("user-intro", "prof-intro");
    const db = {
      from: (table: string) => ({
        select: () => ({
          eq: () => ({
            eq: () => {
              if (table === "knowledge_items") {
                return Promise.resolve({
                  data: [
                    {
                      id: "item-intro",
                      title: "Personal Introduction",
                      classification: "confirmed_fact",
                      content: "I am a full-stack developer building real-time AI apps.",
                    },
                  ],
                  error: null,
                });
              }
              return {
                eq: () => ({
                  limit: () =>
                    Promise.resolve({
                      data: [
                        {
                          id: "chunk-proj",
                          chunk_index: 0,
                          content:
                            "Key design choices and trade-offs that shaped the distributed cache.",
                          knowledge_documents: {
                            file_name: "architecture.pdf",
                            classification: "confirmed_fact",
                            status: "ready",
                          },
                        },
                      ],
                      error: null,
                    }),
                }),
              };
            },
          }),
        }),
      }),
    } as unknown as SupabaseClient;

    const results = await retrieveFastLiveKnowledge(
      db,
      "user-intro",
      "prof-intro",
      "can you please tell me a bit about yourself",
      5
    );

    expect(results.map((r) => r.title)).toContain("Personal Introduction");
    expect(results.map((r) => r.title)).not.toContain("architecture.pdf (Part 1)");
  });

  it("matches pre-warmed intro, org, and FAQ answers deterministically while excluding budget questions", async () => {
    invalidateProfileCaches("user-fast", "prof-fast");
    const db = {
      from: (table: string) => ({
        select: () => ({
          eq: () => ({
            eq: () => {
              if (table === "knowledge_items") {
                return Promise.resolve({
                  data: [
                    {
                      id: "faq-deliverables",
                      title: "Title Sponsor Deliverables",
                      item_type: "faq",
                      classification: "approved_template",
                      content:
                        "Title sponsors receive main-stage branding, booth access, and 350+ developer reach.",
                    },
                  ],
                  error: null,
                });
              }
              return {
                eq: () => ({
                  limit: () => Promise.resolve({ data: [], error: null }),
                }),
              };
            },
          }),
        }),
      }),
    } as unknown as SupabaseClient;

    // Warm snapshot cache so FAQ matching can run cleanly without network delay
    await retrieveFastLiveKnowledge(
      db,
      "user-fast",
      "prof-fast",
      "sponsor deliverables",
      3
    );

    const profile = {
      id: "prof-fast",
      user_id: "user-fast",
      profile_name: "Jatin",
      preferred_language: "English",
      user_introduction: "I am Jatin, Founder of Ergons.",
    } as unknown as AIProfile;

    setPrewarmedAnswers("user-fast", "prof-fast", {
      preferredLanguage: "English",
      intro: "Hi, I'm Jatin, Founder of Ergons, where we host free developer meetups.",
      org: "Ergons connects 350+ builders across Delhi NCR through hands-on meetups.",
      factsUsed: [],
    });

    const introHit = matchPrewarmedLiveResponse({
      userId: "user-fast",
      profile,
      utterance: "Can you tell me a bit about yourself?",
      responseLanguage: "English",
    });
    expect(introHit?.text).toContain("Founder of Ergons");

    const orgHit = matchPrewarmedLiveResponse({
      userId: "user-fast",
      profile,
      utterance: "What does your organization actually do?",
      responseLanguage: "English",
    });
    expect(orgHit?.text).toContain("350+ builders");

    const faqHit = matchPrewarmedLiveResponse({
      userId: "user-fast",
      profile,
      utterance: "What are the title sponsor deliverables?",
      responseLanguage: "English",
    });
    expect(faqHit?.text).toContain("main-stage branding");

    const budgetMiss = matchPrewarmedLiveResponse({
      userId: "user-fast",
      profile,
      utterance: "What is your sponsorship budget for this event?",
      responseLanguage: "English",
    });
    expect(budgetMiss).toBeNull();
  });
});
