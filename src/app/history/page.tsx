"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  Download,
  Edit3,
  History,
  Loader2,
  Search,
  Trash2,
} from "lucide-react";
import {
  EmptyState,
  ErrorBanner,
  LoadingState,
  PageHeader,
} from "@/components/ui/StateViews";
import { formatDurationMs, formatRelativeDate } from "@/lib/utils";
import type { LiveSession, TranscriptSegment } from "@/types/domain";

interface SessionWithProfile extends LiveSession {
  ai_profiles?: { id: string; name: string; organization_name: string } | null;
}

export default function SessionHistoryPage() {
  const [sessions, setSessions] = useState<SessionWithProfile[]>([]);
  const [selectedSession, setSelectedSession] = useState<SessionWithProfile | null>(
    null
  );
  const [segments, setSegments] = useState<TranscriptSegment[]>([]);
  const [searchQuery, setSearchQuery] = useState("");
  const [notesDraft, setNotesDraft] = useState("");
  const [savingNotes, setSavingNotes] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadSessions = useCallback(async (q = "") => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(
        `/api/live/sessions${q ? `?q=${encodeURIComponent(q)}` : ""}`
      );
      const data = (await res.json()) as {
        sessions?: SessionWithProfile[];
        error?: string;
      };
      if (!res.ok) throw new Error(data.error || "Failed to load session history.");
      const list = data.sessions ?? [];
      setSessions(list);

      const urlId =
        typeof window !== "undefined"
          ? new URLSearchParams(window.location.search).get("sessionId")
          : null;
      const targetId =
        (urlId && list.find((s) => s.id === urlId)?.id) || list[0]?.id || "";
      if (targetId) {
        await openSession(targetId);
      } else {
        setSelectedSession(null);
        setSegments([]);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load history.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadSessions();
  }, [loadSessions]);

  const openSession = async (id: string) => {
    const res = await fetch(`/api/live/sessions/${id}`);
    const data = (await res.json()) as {
      session?: SessionWithProfile;
      segments?: TranscriptSegment[];
    };
    if (res.ok && data.session) {
      setSelectedSession(data.session);
      setNotesDraft(data.session.user_notes || "");
      setSegments(data.segments ?? []);
    }
  };

  const handleRename = async (session: SessionWithProfile) => {
    const nextTitle = window.prompt("Rename session:", session.title);
    if (!nextTitle || !nextTitle.trim()) return;
    const res = await fetch(`/api/live/sessions/${session.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title: nextTitle.trim() }),
    });
    if (res.ok) {
      setSessions((prev) =>
        prev.map((s) =>
          s.id === session.id ? { ...s, title: nextTitle.trim() } : s
        )
      );
      if (selectedSession?.id === session.id) {
        setSelectedSession({ ...selectedSession, title: nextTitle.trim() });
      }
    }
  };

  const handleSaveNotes = async () => {
    if (!selectedSession) return;
    setSavingNotes(true);
    const res = await fetch(`/api/live/sessions/${selectedSession.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ user_notes: notesDraft }),
    });
    if (res.ok) {
      setSelectedSession({ ...selectedSession, user_notes: notesDraft });
    }
    setSavingNotes(false);
  };

  const handleDeleteSession = async (id: string) => {
    if (!window.confirm("Delete this session and its transcript?")) return;
    const res = await fetch(`/api/live/sessions/${id}`, { method: "DELETE" });
    if (res.ok) {
      const remaining = sessions.filter((s) => s.id !== id);
      setSessions(remaining);
      if (selectedSession?.id === id) {
        if (remaining[0]) {
          await openSession(remaining[0].id);
        } else {
          setSelectedSession(null);
          setSegments([]);
        }
      }
    }
  };

  const exportMarkdown = () => {
    if (!selectedSession) return;
    const lines = [
      `# ${selectedSession.title}`,
      `- Date: ${new Date(selectedSession.started_at).toLocaleString()}`,
      `- Profile: ${selectedSession.ai_profiles?.name || "Unknown"}`,
      `- Providers: ${selectedSession.stt_provider} / ${selectedSession.ai_provider} (${selectedSession.ai_model})`,
      "",
      selectedSession.summary ? `## Summary\n${selectedSession.summary}\n` : "",
      selectedSession.user_notes ? `## Notes\n${selectedSession.user_notes}\n` : "",
      "## Transcript & Suggestions",
      ...segments.map(
        (seg) =>
          `### [${formatDurationMs(seg.started_ms)}] ${seg.speaker_label}\n${seg.text}\n${
            seg.ai_suggestion ? `> **Copilot Suggestion:** ${seg.ai_suggestion}` : ""
          }\n`
      ),
    ];

    const blob = new Blob([lines.join("\n")], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${selectedSession.title.toLowerCase().replace(/[^a-z0-9]+/g, "-")}.md`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Session History"
        description="Search past live conversations, review AI suggestions, edit notes, and export transcripts."
        actions={
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void loadSessions(searchQuery);
            }}
            className="flex gap-2"
          >
            <input
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search"
              aria-label="Search sessions"
              className="input-field w-52"
            />
            <button type="submit" className="btn-secondary" aria-label="Search">
              <Search className="h-4 w-4" strokeWidth={1.5} />
            </button>
          </form>
        }
      />

      {error && <ErrorBanner message={error} onRetry={() => loadSessions(searchQuery)} />}

      {loading ? (
        <LoadingState label="Loading session history" />
      ) : sessions.length === 0 ? (
        <EmptyState
          icon={History}
          title="No saved sessions found"
          description="Live conversations you run (when transcript saving is enabled) appear here with summaries and exportable transcripts."
          action={
            <Link href="/live" className="btn-primary">
              Open live room
            </Link>
          }
        />
      ) : (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* Session List */}
          <div className="space-y-2 lg:col-span-4">
            {sessions.map((s) => (
              <div
                key={s.id}
                className={`card flex items-center justify-between gap-2 p-3.5 transition-colors duration-150 ${
                  selectedSession?.id === s.id
                    ? "border-[var(--accent)] bg-surface-3"
                    : "hover:border-border-strong"
                }`}
              >
                <button
                  type="button"
                  onClick={() => openSession(s.id)}
                  className="min-w-0 flex-1 text-left"
                >
                  <p className="truncate text-sm font-medium">{s.title}</p>
                  <p className="mt-0.5 truncate text-xs text-[var(--text-muted)]">
                    {s.ai_profiles?.name || "Profile"} ·{" "}
                    {formatRelativeDate(s.started_at)}
                  </p>
                </button>
                <div className="flex shrink-0 items-center gap-1">
                  <button
                    type="button"
                    onClick={() => handleRename(s)}
                    className="btn-ghost p-1.5"
                    aria-label="Rename session"
                  >
                    <Edit3 className="h-3.5 w-3.5" strokeWidth={1.5} />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDeleteSession(s.id)}
                    className="btn-ghost p-1.5 text-[var(--negative)]"
                    aria-label="Delete session"
                  >
                    <Trash2 className="h-3.5 w-3.5" strokeWidth={1.5} />
                  </button>
                </div>
              </div>
            ))}
          </div>

          {/* Selected Session Details */}
          <div className="lg:col-span-8">
            {selectedSession && (
              <div className="card p-5 space-y-5">
                <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border-subtle pb-4">
                  <div>
                    <h2 className="text-lg font-medium">{selectedSession.title}</h2>
                    <p className="font-mono text-xs text-[var(--text-muted)]">
                      {new Date(selectedSession.started_at).toLocaleString()} ·{" "}
                      {selectedSession.stt_provider} · {selectedSession.ai_model}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={exportMarkdown}
                    className="btn-secondary text-xs"
                  >
                    <Download className="h-3.5 w-3.5" strokeWidth={1.5} />
                    Export Markdown
                  </button>
                </div>

                {selectedSession.summary && (
                  <div className="rounded-lg border border-border-subtle bg-surface-3 p-4">
                    <h3 className="mb-1.5 text-xs font-medium text-[var(--text-secondary)]">
                      Conversation summary
                    </h3>
                    <p className="text-sm text-[var(--text-secondary)] whitespace-pre-wrap">
                      {selectedSession.summary}
                    </p>
                  </div>
                )}

                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <label
                      htmlFor="session-notes"
                      className="text-xs font-medium text-[var(--text-secondary)]"
                    >
                      Notes
                    </label>
                    <button
                      type="button"
                      disabled={savingNotes}
                      onClick={handleSaveNotes}
                      className="btn-secondary h-7 px-2.5 text-xs"
                    >
                      {savingNotes && <Loader2 className="h-3 w-3 animate-spin" strokeWidth={1.5} />}
                      Save notes
                    </button>
                  </div>
                  <textarea
                    id="session-notes"
                    rows={3}
                    value={notesDraft}
                    onChange={(e) => setNotesDraft(e.target.value)}
                    placeholder="Add post-meeting notes, commitments, or follow-up items"
                    className="input-field text-xs"
                  />
                </div>

                <div className="space-y-3">
                  <h3 className="text-xs font-medium text-[var(--text-secondary)]">
                    Transcript &amp; suggestions ({segments.length} turns)
                  </h3>
                  {segments.length === 0 ? (
                    <p className="text-xs text-[var(--text-muted)]">
                      No transcript segments recorded for this session.
                    </p>
                  ) : (
                    <div className="space-y-2.5">
                      {segments.map((seg) => (
                        <div
                          key={seg.id}
                          className="rounded-lg border border-border-subtle bg-surface-3 p-3.5 space-y-2"
                        >
                          <div className="flex items-center justify-between text-xs">
                            <span className="font-medium text-[var(--accent-text)]">
                              {seg.speaker_label}
                            </span>
                            <span className="font-mono tabular-nums text-[var(--text-muted)]">
                              {formatDurationMs(seg.started_ms)}
                            </span>
                          </div>
                          <p className="text-sm">{seg.text}</p>
                          {seg.ai_suggestion && (
                            <div className="rounded-lg border border-border-subtle bg-surface-0 p-2.5 text-xs text-[var(--text-secondary)]">
                              <span className="font-medium text-[var(--positive)]">
                                Suggested:{" "}
                              </span>
                              {seg.ai_suggestion}
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
