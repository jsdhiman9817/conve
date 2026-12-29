"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  Check,
  Copy,
  Edit3,
  Eraser,
  Loader2,
  MessageSquare,
  Plus,
  RefreshCw,
  Send,
  Trash2,
} from "lucide-react";
import {
  EmptyState,
  ErrorBanner,
  LoadingState,
  PageHeader,
} from "@/components/ui/StateViews";
import {
  fetchBootstrapData,
  getCachedBootstrapSnapshot,
} from "@/lib/cache/client-store";
import { consumeSSEStream } from "@/lib/streaming/sse-client";
import { CLASSIFICATION_META, formatRelativeDate } from "@/lib/utils";
import type {
  AIProfile,
  PrepConversation,
  PrepMessage,
  RetrievedKnowledge,
} from "@/types/domain";

const QUICK_PROMPTS = [
  "Explain my organization in detail using only confirmed facts.",
  "Tell me how to introduce myself naturally in 20 seconds.",
  "What benefits can we offer a sponsor or partner?",
  "What tough questions might they ask, and how should I answer?",
  "Explain our main offering in simple, clear English.",
  "What important information am I still missing?",
];

export default function PrepChatPage() {
  const [profiles, setProfiles] = useState<AIProfile[]>([]);
  const [selectedProfileId, setSelectedProfileId] = useState("");
  const [conversations, setConversations] = useState<PrepConversation[]>([]);
  const [activeConvId, setActiveConvId] = useState<string>("");
  const [messages, setMessages] = useState<PrepMessage[]>([]);
  const [streamingText, setStreamingText] = useState("");
  const [streamingSources, setStreamingSources] = useState<RetrievedKnowledge[]>([]);
  const [streaming, setStreaming] = useState(false);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const pick = (list: AIProfile[]) => {
      setProfiles(list);
      const urlId =
        typeof window !== "undefined"
          ? new URLSearchParams(window.location.search).get("profileId")
          : null;
      const chosen =
        (urlId && list.find((p) => p.id === urlId)?.id) || list[0]?.id || "";
      setSelectedProfileId((prev) => prev || chosen);
      if (!chosen) setLoading(false);
    };
    const cached = getCachedBootstrapSnapshot();
    if (cached) pick(cached.profiles);

    const loadProfiles = async () => {
      try {
        const boot = await fetchBootstrapData();
        pick(boot.profiles);
      } catch (err) {
        if (!cached) {
          setError(err instanceof Error ? err.message : "Failed to load profiles.");
          setLoading(false);
        }
      }
    };
    void loadProfiles();
  }, []);

  const loadConversations = useCallback(async () => {
    if (!selectedProfileId) return;
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/prep/conversations?profileId=${selectedProfileId}`);
      const data = (await res.json()) as {
        conversations?: PrepConversation[];
        error?: string;
      };
      if (!res.ok) throw new Error(data.error || "Failed to load chats.");
      const list = data.conversations ?? [];
      setConversations(list);
      if (list.length > 0) {
        setActiveConvId(list[0].id);
      } else {
        setActiveConvId("");
        setMessages([]);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load conversations.");
    } finally {
      setLoading(false);
    }
  }, [selectedProfileId]);

  useEffect(() => {
    void loadConversations();
  }, [loadConversations]);

  useEffect(() => {
    if (!activeConvId) return;
    const loadMessages = async () => {
      const res = await fetch(`/api/prep/conversations/${activeConvId}`);
      const data = (await res.json()) as {
        messages?: PrepMessage[];
        error?: string;
      };
      if (res.ok) {
        setMessages(data.messages ?? []);
      }
    };
    void loadMessages();
  }, [activeConvId]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, streamingText]);

  const createNewConversation = async (): Promise<string | null> => {
    if (!selectedProfileId) return null;
    const res = await fetch("/api/prep/conversations", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ profileId: selectedProfileId }),
    });
    const data = (await res.json()) as {
      conversation?: PrepConversation;
      error?: string;
    };
    if (!res.ok || !data.conversation) {
      setError(data.error || "Failed to create conversation.");
      return null;
    }
    setConversations((prev) => [data.conversation!, ...prev]);
    setActiveConvId(data.conversation.id);
    setMessages([]);
    return data.conversation.id;
  };

  const handleRenameConversation = async (conv: PrepConversation) => {
    const nextTitle = window.prompt("Rename preparation chat:", conv.title);
    if (!nextTitle || !nextTitle.trim()) return;
    const res = await fetch(`/api/prep/conversations/${conv.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title: nextTitle.trim() }),
    });
    if (res.ok) {
      setConversations((prev) =>
        prev.map((c) => (c.id === conv.id ? { ...c, title: nextTitle.trim() } : c))
      );
    }
  };

  const handleClearConversation = async () => {
    if (!activeConvId) return;
    if (!window.confirm("Clear all messages in this preparation chat?")) return;
    const res = await fetch(`/api/prep/conversations/${activeConvId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ clearMessages: true }),
    });
    if (res.ok) {
      setMessages([]);
    }
  };

  const handleDeleteConversation = async (convId: string) => {
    const res = await fetch(`/api/prep/conversations/${convId}`, { method: "DELETE" });
    if (res.ok) {
      const remaining = conversations.filter((c) => c.id !== convId);
      setConversations(remaining);
      if (activeConvId === convId) {
        setActiveConvId(remaining[0]?.id ?? "");
        if (!remaining[0]) setMessages([]);
      }
    }
  };

  const sendMessage = async (
    text: string,
    action:
      | "chat"
      | "regenerate"
      | "shorter"
      | "professional"
      | "simpler"
      | "explain_further" = "chat"
  ) => {
    if (!selectedProfileId || !text.trim() || streaming) return;

    let convId = activeConvId;
    if (!convId) {
      const created = await createNewConversation();
      if (!created) return;
      convId = created;
    }

    setError(null);
    setStreaming(true);
    setStreamingText("");
    setStreamingSources([]);

    const optimisticUser: PrepMessage = {
      id: `temp-${Date.now()}`,
      conversation_id: convId,
      role: "user",
      content:
        action === "chat"
          ? text.trim()
          : `[${action.replace("_", " ").toUpperCase()}] ${text.trim()}`,
      sources: [],
      created_at: new Date().toISOString(),
    };
    setMessages((prev) => [...prev, optimisticUser]);
    if (action === "chat") setInput("");

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    try {
      await consumeSSEStream(
        "/api/prep/chat",
        {
          conversationId: convId,
          profileId: selectedProfileId,
          message: text.trim(),
          action,
        },
        {
          onEvent: (event, data) => {
            if (event === "sources") {
              const payload = data as { sources?: RetrievedKnowledge[] };
              setStreamingSources(payload.sources ?? []);
            } else if (event === "delta") {
              const payload = data as { text?: string };
              if (payload.text) {
                setStreamingText((prev) => prev + payload.text);
              }
            } else if (event === "done") {
              const payload = data as { message?: PrepMessage };
              if (payload.message) {
                setMessages((prev) => [...prev, payload.message!]);
              }
              setStreamingText("");
              void loadConversationsListOnly();
            } else if (event === "error") {
              const payload = data as { error?: string };
              setError(payload.error || "Preparation chat failed.");
            }
          },
          onError: (err) => setError(err.message),
        },
        controller.signal
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to send message.");
    } finally {
      setStreaming(false);
    }
  };

  const loadConversationsListOnly = async () => {
    if (!selectedProfileId) return;
    const res = await fetch(`/api/prep/conversations?profileId=${selectedProfileId}`);
    if (res.ok) {
      const data = (await res.json()) as { conversations?: PrepConversation[] };
      setConversations(data.conversations ?? []);
    }
  };

  const handleCopy = async (id: string, content: string) => {
    await navigator.clipboard.writeText(content);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 1500);
  };

  const lastUserPrompt =
    [...messages].reverse().find((m) => m.role === "user")?.content ?? "";

  return (
    <div className="space-y-4">
      <PageHeader
        title="Preparation Chat"
        description="Ask unlimited questions grounded in your selected profile and knowledge base before going live."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={selectedProfileId}
              onChange={(e) => setSelectedProfileId(e.target.value)}
              className="input-field w-56"
              aria-label="Select profile"
            >
              {profiles.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
            <button
              type="button"
              disabled={!selectedProfileId}
              onClick={createNewConversation}
              className="btn-primary"
            >
              <Plus className="h-4 w-4" strokeWidth={1.5} />
              New chat
            </button>
          </div>
        }
      />

      {error && <ErrorBanner message={error} />}

      {!selectedProfileId && !loading ? (
        <EmptyState
          icon={MessageSquare}
          title="No profile available"
          description="Create a profile first so the preparation assistant knows your organization, goals, and documents."
          action={
            <Link href="/profiles?new=1" className="btn-primary">
              Create profile
            </Link>
          }
        />
      ) : loading ? (
        <LoadingState label="Loading preparation chats..." />
      ) : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-4">
          {/* Conversation History Sidebar */}
          <div className="card flex max-h-60 flex-col p-3 lg:col-span-1 lg:h-[calc(100dvh-12.5rem)] lg:max-h-none min-h-0">
            <div className="mb-2 flex items-center justify-between px-1">
              <span className="text-xs font-medium text-[var(--text-muted)]">
                Chat history
              </span>
              {activeConvId && (
                <button
                  type="button"
                  onClick={handleClearConversation}
                  className="btn-ghost px-1.5 py-1 text-[11px]"
                  title="Clear current conversation"
                >
                  <Eraser className="h-3.5 w-3.5" strokeWidth={1.5} />
                  Clear
                </button>
              )}
            </div>

            <div className="flex-1 space-y-1 overflow-y-auto">
              {conversations.length === 0 ? (
                <p className="px-2 py-4 text-xs text-[var(--text-muted)]">
                  Start typing below to create your first preparation thread.
                </p>
              ) : (
                conversations.map((conv) => (
                  <div
                    key={conv.id}
                    className={`group flex items-center justify-between gap-1 rounded-lg px-2.5 py-2 text-xs transition-colors ${
                      conv.id === activeConvId
                        ? "bg-[var(--accent-muted)] text-[var(--accent-text)]"
                        : "text-[var(--text-secondary)] hover:bg-surface-3"
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => setActiveConvId(conv.id)}
                      className="min-w-0 flex-1 text-left"
                    >
                      <p className="truncate font-medium">{conv.title}</p>
                      <p className="tabular-nums text-[11px] opacity-75">
                        {formatRelativeDate(conv.updated_at)}
                      </p>
                    </button>
                    <div className="flex shrink-0 items-center gap-0.5 opacity-80 group-hover:opacity-100">
                      <button
                        type="button"
                        onClick={() => handleRenameConversation(conv)}
                        className="p-1 hover:text-[var(--text-primary)]"
                        aria-label="Rename chat"
                      >
                        <Edit3 className="h-3 w-3" strokeWidth={1.5} />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteConversation(conv.id)}
                        className="rounded p-1 text-[var(--negative)] hover:bg-[var(--negative-muted)]"
                        aria-label="Delete chat"
                      >
                        <Trash2 className="h-3 w-3" strokeWidth={1.5} />
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>

          {/* Chat Workspace */}
          <div className="card flex min-h-[420px] h-[68dvh] flex-col overflow-hidden lg:col-span-3 lg:h-[calc(100dvh-12.5rem)]">
            <div className="flex-1 space-y-4 overflow-y-auto p-4 sm:p-5">
              {messages.length === 0 && !streamingText && (
                <div className="space-y-4 py-4">
                  <div className="flex items-center gap-2 text-sm font-medium text-[var(--text-primary)]">
                    <MessageSquare className="h-4 w-4 text-[var(--accent-text)]" strokeWidth={1.5} />
                    <span>Ask anything about this profile</span>
                  </div>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    {QUICK_PROMPTS.map((q) => (
                      <button
                        key={q}
                        type="button"
                        onClick={() => sendMessage(q, "chat")}
                        className="rounded-lg border border-border-subtle bg-surface-3 px-3.5 py-2.5 text-left text-xs text-[var(--text-secondary)] hover:border-border-strong hover:text-[var(--text-primary)] transition-colors"
                      >
                        {q}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {messages.map((msg) => (
                <div
                  key={msg.id}
                  className={`flex flex-col ${
                    msg.role === "user" ? "items-end" : "items-start"
                  }`}
                >
                  <div
                    className={`max-w-[92%] rounded-xl px-4 py-3 text-sm leading-relaxed sm:max-w-[82%] ${
                      msg.role === "user"
                        ? "border border-[var(--accent)]/40 bg-[var(--accent-muted)] text-[var(--text-primary)]"
                        : "border border-border-subtle bg-surface-3 text-[var(--text-primary)]"
                    }`}
                  >
                    <p className="whitespace-pre-wrap">{msg.content}</p>

                    {msg.role === "assistant" && msg.sources?.length > 0 && (
                      <div className="mt-3 flex flex-wrap gap-1.5 border-t border-border-subtle pt-2.5">
                        {msg.sources.slice(0, 4).map((src, idx) => {
                          const meta = CLASSIFICATION_META[src.classification];
                          return (
                            <span
                              key={`${src.source_id}-${idx}`}
                              className={`rounded-md border px-2 py-0.5 text-[11px] font-medium ${
                                meta?.badgeClass || "border-border-subtle text-[var(--text-muted)]"
                              }`}
                            >
                              {src.title}
                            </span>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  {msg.role === "assistant" && (
                    <div className="mt-1.5 flex flex-wrap items-center gap-1">
                      <button
                        type="button"
                        onClick={() => handleCopy(msg.id, msg.content)}
                        className="btn-ghost px-2 py-1 text-[11px]"
                      >
                        {copiedId === msg.id ? (
                          <Check className="h-3 w-3 text-[var(--positive)]" strokeWidth={1.5} />
                        ) : (
                          <Copy className="h-3 w-3" strokeWidth={1.5} />
                        )}
                        Copy
                      </button>
                      <button
                        type="button"
                        disabled={streaming}
                        onClick={() =>
                          sendMessage(lastUserPrompt || msg.content, "regenerate")
                        }
                        className="btn-ghost px-2 py-1 text-[11px]"
                      >
                        <RefreshCw className="h-3 w-3" strokeWidth={1.5} />
                        Regenerate
                      </button>
                      <button
                        type="button"
                        disabled={streaming}
                        onClick={() => sendMessage(msg.content, "shorter")}
                        className="btn-ghost px-2 py-1 text-[11px]"
                      >
                        Shorter
                      </button>
                      <button
                        type="button"
                        disabled={streaming}
                        onClick={() => sendMessage(msg.content, "professional")}
                        className="btn-ghost px-2 py-1 text-[11px]"
                      >
                        More professional
                      </button>
                      <button
                        type="button"
                        disabled={streaming}
                        onClick={() => sendMessage(msg.content, "simpler")}
                        className="btn-ghost px-2 py-1 text-[11px]"
                      >
                        Simpler English
                      </button>
                      <button
                        type="button"
                        disabled={streaming}
                        onClick={() => sendMessage(msg.content, "explain_further")}
                        className="btn-ghost px-2 py-1 text-[11px]"
                      >
                        Explain further
                      </button>
                    </div>
                  )}
                </div>
              ))}

              {streaming && (
                <div className="flex flex-col items-start">
                  <div className="max-w-[92%] rounded-xl border border-border-subtle bg-surface-3 px-4 py-3 text-sm leading-relaxed sm:max-w-[82%]">
                    {streamingText ? (
                      <p className="whitespace-pre-wrap">{streamingText}</p>
                    ) : (
                      <span className="flex items-center gap-2 text-xs text-[var(--text-secondary)]">
                        <Loader2 className="h-3.5 w-3.5 animate-spin text-[var(--accent-text)]" strokeWidth={1.5} />
                        Retrieving profile facts and drafting...
                      </span>
                    )}
                    {streamingSources.length > 0 && (
                      <div className="mt-2.5 flex flex-wrap gap-1.5 border-t border-border-subtle pt-2">
                        {streamingSources.slice(0, 4).map((src, idx) => (
                          <span
                            key={`${src.source_id}-${idx}`}
                            className="rounded-md border border-border-subtle bg-surface-2 px-2 py-0.5 text-[11px] text-[var(--text-muted)]"
                          >
                            {src.title}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              )}

              <div ref={bottomRef} />
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                void sendMessage(input, "chat");
              }}
              className="flex items-end gap-2 border-t border-border-subtle bg-surface-2 p-3"
            >
              <textarea
                rows={1}
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    void sendMessage(input, "chat");
                  }
                }}
                placeholder="Ask a question"
                aria-label="Preparation question"
                className="input-field max-h-32 min-h-[40px] resize-none py-2.5"
              />
              <button
                type="submit"
                disabled={streaming || !input.trim()}
                className="btn-primary h-10 shrink-0 px-4"
                aria-label="Send question"
              >
                {streaming ? (
                  <Loader2 className="h-4 w-4 animate-spin" strokeWidth={1.5} />
                ) : (
                  <Send className="h-4 w-4" strokeWidth={1.5} />
                )}
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
