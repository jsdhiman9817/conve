import { z } from "zod";
import { getAIAdapter } from "@/lib/ai/registry";
import {
  buildCommunicationStyleRules,
  formatClassifiedKnowledge,
  formatProfileSummaryBlock,
  retrieveProfileContext,
  TRUTHFULNESS_CORE_DIRECTIVE,
} from "@/lib/knowledge/retriever";
import {
  getCachedAICredential,
  getCachedProfile,
} from "@/lib/live/context-cache";
import { checkRateLimit } from "@/lib/security/rate-limit";
import { getAuthenticatedContext } from "@/lib/supabase/server";
import type { AIProfile, AIProviderId } from "@/types/domain";

const prepChatSchema = z.object({
  conversationId: z.string().uuid(),
  profileId: z.string().uuid(),
  message: z.string().min(1).max(6000),
  action: z
    .enum(["chat", "regenerate", "shorter", "professional", "simpler", "explain_further"])
    .optional(),
  provider: z
    .enum(["openai", "gemini", "anthropic", "nvidia", "openai_compatible"])
    .optional(),
  model: z.string().max(120).optional(),
});

const ACTION_INSTRUCTIONS: Record<string, string> = {
  chat: "",
  regenerate:
    "Provide a fresh, well-structured alternative answer to the user's previous question.",
  shorter:
    "Rewrite the previous answer to be significantly shorter and crisp, ideal to say in under 15 seconds.",
  professional:
    "Rewrite the previous answer in a polished, executive, confident professional tone while staying natural.",
  simpler:
    "Rewrite the previous answer in plain, simple, easy-to-speak English without jargon.",
  explain_further:
    "Expand on the previous answer with practical reasoning, concrete phrasing options, and why this framing works.",
};

export async function POST(request: Request) {
  const { supabase, user, configured } = await getAuthenticatedContext();
  if (!configured || !supabase) {
    return new Response(JSON.stringify({ error: "Supabase not configured." }), {
      status: 503,
    });
  }
  if (!user) {
    return new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401 });
  }

  const limit = checkRateLimit(`prep-chat:${user.id}`, 30, 60_000);
  if (!limit.allowed) {
    return new Response(
      JSON.stringify({ error: `Rate limit reached. Retry in ${limit.retryAfterSec}s.` }),
      { status: 429 }
    );
  }

  const body = await request.json().catch(() => null);
  const parsed = prepChatSchema.safeParse(body);
  if (!parsed.success) {
    return new Response(JSON.stringify({ error: "Invalid preparation chat request." }), {
      status: 400,
    });
  }

  const { conversationId, profileId, message, action = "chat", provider, model } =
    parsed.data;

  let profile: AIProfile | null;
  let conversation: { id: string; title: string } | null;
  let credential;
  let historyRows: Array<{ role: string; content: string }> | null;

  try {
    const [profRes, convRes, credRes, histRes] = await Promise.all([
      getCachedProfile(supabase, user.id, profileId),
      supabase
        .from("prep_conversations")
        .select("id, title")
        .eq("id", conversationId)
        .eq("profile_id", profileId)
        .eq("user_id", user.id)
        .maybeSingle(),
      getCachedAICredential(
        supabase,
        user.id,
        provider as AIProviderId | undefined,
        model
      ),
      supabase
        .from("prep_messages")
        .select("role, content")
        .eq("conversation_id", conversationId)
        .eq("user_id", user.id)
        .order("created_at", { ascending: true })
        .limit(20),
    ]);
    profile = profRes;
    conversation = convRes.data;
    credential = credRes;
    historyRows = histRes.data;
  } catch (err) {
    return new Response(
      JSON.stringify({
        error: err instanceof Error ? err.message : "Missing AI credentials.",
      }),
      { status: 400 }
    );
  }

  if (!profile) {
    return new Response(JSON.stringify({ error: "AI Profile not found." }), {
      status: 404,
    });
  }

  if (!conversation) {
    return new Response(JSON.stringify({ error: "Conversation not found." }), {
      status: 404,
    });
  }

  // Persist user message, update title if first turn, and retrieve knowledge concurrently
  const userContentToStore =
    action === "chat"
      ? message.trim()
      : `[${action.replace("_", " ").toUpperCase()}] ${message.trim()}`;

  const [retrievedSources] = await Promise.all([
    retrieveProfileContext(supabase, user.id, profileId, message, 8),
    supabase.from("prep_messages").insert({
      user_id: user.id,
      conversation_id: conversationId,
      role: "user",
      content: userContentToStore,
      sources: [],
    }),
    (historyRows?.length ?? 0) === 0 && conversation.title === "New Preparation Chat"
      ? supabase
          .from("prep_conversations")
          .update({ title: message.trim().slice(0, 64) })
          .eq("id", conversationId)
      : Promise.resolve(),
  ]);

  const systemPrompt = [
    `You are the Pre-Conversation Preparation Copilot for the profile "${profile.name}".`,
    TRUTHFULNESS_CORE_DIRECTIVE,
    `COMMUNICATION PREFERENCES:\n${buildCommunicationStyleRules(profile as AIProfile)}`,
    `PROFILE BACKGROUND:\n${formatProfileSummaryBlock(profile as AIProfile)}`,
    `RETRIEVED KNOWLEDGE BASE CONTEXT:\n${formatClassifiedKnowledge(retrievedSources)}`,
    `PREPARATION CHAT GUIDELINES:
- Remember previous preparation messages in this thread and avoid asking the user to repeat facts already in their profile.
- Explain difficult concepts in simple, practical English.
- Provide natural spoken English sentences the user can actually say aloud, and briefly explain why the wording works.
- Flag any missing, conflicting, or unverified information honestly if relevant to the user's question.`,
    ACTION_INSTRUCTIONS[action] ? `SPECIAL INSTRUCTION: ${ACTION_INSTRUCTIONS[action]}` : "",
  ]
    .filter(Boolean)
    .join("\n\n");

  const aiMessages = [
    { role: "system" as const, content: systemPrompt },
    ...(historyRows ?? []).map((m) => ({
      role: m.role as "user" | "assistant",
      content: m.content,
    })),
    { role: "user" as const, content: userContentToStore },
  ];

  const adapter = getAIAdapter(credential.provider);
  const encoder = new TextEncoder();

  const stream = new ReadableStream({
    async start(controller) {
      const sendEvent = (event: string, data: unknown) => {
        controller.enqueue(
          encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)
        );
      };

      sendEvent("sources", { sources: retrievedSources });
      let fullText = "";

      try {
        for await (const chunk of adapter.streamChat({
          apiKey: credential.apiKey,
          model: credential.model,
          baseUrl: credential.baseUrl,
          messages: aiMessages,
          temperature: 0.45,
          maxTokens: 1400,
          lowLatency: true,
          signal: request.signal,
        })) {
          if (chunk.type === "delta" && chunk.text) {
            fullText += chunk.text;
            sendEvent("delta", { text: chunk.text });
          }
        }

        const { data: savedMsg } = await supabase
          .from("prep_messages")
          .insert({
            user_id: user.id,
            conversation_id: conversationId,
            role: "assistant",
            content: fullText,
            sources: retrievedSources,
          })
          .select("*")
          .single();

        await supabase
          .from("ai_profiles")
          .update({ last_used_at: new Date().toISOString() })
          .eq("id", profileId);

        sendEvent("done", { message: savedMsg, fullText });
      } catch (err) {
        sendEvent("error", {
          error: err instanceof Error ? err.message : "Preparation AI stream failed.",
        });
      } finally {
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
    },
  });
}
