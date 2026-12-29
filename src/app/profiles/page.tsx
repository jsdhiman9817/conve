"use client";

import { useCallback, useEffect, useState } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import {
  Archive,
  ArchiveRestore,
  BookOpen,
  CheckCircle2,
  Copy,
  Edit3,
  MessageSquare,
  Plus,
  Radio,
  Trash2,
  Users,
} from "lucide-react";

const ProfileEditorModal = dynamic(
  () =>
    import("@/components/profiles/ProfileEditorModal").then(
      (mod) => mod.ProfileEditorModal
    ),
  { ssr: false }
);
import {
  EmptyState,
  ErrorBanner,
  LoadingState,
  PageHeader,
} from "@/components/ui/StateViews";
import { invalidateBootstrapCache } from "@/lib/cache/client-store";
import { formatRelativeDate } from "@/lib/utils";
import type { AIProfile } from "@/types/domain";

export default function ProfilesPage() {
  const [profiles, setProfiles] = useState<AIProfile[]>([]);
  const [loading, setLoading] = useState(true);
  const [showArchived, setShowArchived] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [editingProfile, setEditingProfile] = useState<AIProfile | null>(null);
  const [modalOpen, setModalOpen] = useState(false);

  const loadProfiles = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/profiles?archived=${showArchived}`);
      const data = (await res.json()) as { profiles?: AIProfile[]; error?: string };
      if (!res.ok) {
        setError(data.error || "Failed to load profiles.");
        return;
      }
      setProfiles(data.profiles ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Network error loading profiles.");
    } finally {
      setLoading(false);
    }
  }, [showArchived]);

  useEffect(() => {
    void loadProfiles();
  }, [loadProfiles]);

  useEffect(() => {
    if (typeof window !== "undefined") {
      const params = new URLSearchParams(window.location.search);
      if (params.get("new") === "1") {
        setEditingProfile(null);
        setModalOpen(true);
      }
    }
  }, []);

  const handleDuplicate = async (profile: AIProfile) => {
    const res = await fetch(`/api/profiles/${profile.id}/duplicate`, {
      method: "POST",
    });
    if (res.ok) {
      invalidateBootstrapCache();
      await loadProfiles();
    } else {
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      setError(data.error || "Failed to duplicate profile.");
    }
  };

  const handleToggleArchive = async (profile: AIProfile) => {
    const res = await fetch(`/api/profiles/${profile.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ is_archived: !profile.is_archived }),
    });
    if (res.ok) {
      invalidateBootstrapCache();
      await loadProfiles();
    }
  };

  const handleDelete = async (profile: AIProfile) => {
    if (
      !window.confirm(
        `Delete profile "${profile.name}"? This also removes its isolated documents, facts, and prep chats.`
      )
    ) {
      return;
    }
    const res = await fetch(`/api/profiles/${profile.id}`, { method: "DELETE" });
    if (res.ok) {
      invalidateBootstrapCache();
      setProfiles((prev) => prev.filter((p) => p.id !== profile.id));
    } else {
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      setError(data.error || "Failed to delete profile.");
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="AI Profiles"
        description="Create isolated context profiles for sponsorship calls, partnerships, interviews, and English practice."
        actions={
          <>
            <button
              type="button"
              onClick={() => setShowArchived((v) => !v)}
              className="btn-secondary"
            >
              {showArchived ? "Hide archived" : "Show archived"}
            </button>
            <button
              type="button"
              onClick={() => {
                setEditingProfile(null);
                setModalOpen(true);
              }}
              className="btn-primary"
            >
              <Plus className="h-4 w-4" strokeWidth={1.5} />
              New profile
            </button>
          </>
        }
      />

      {error && <ErrorBanner message={error} onRetry={loadProfiles} />}

      {loading ? (
        <LoadingState label="Loading profiles..." />
      ) : profiles.length === 0 ? (
        <EmptyState
          icon={Users}
          title="No profiles yet"
          description="Create a dedicated profile with your organization details, conversation objectives, and speaking preferences."
          action={
            <button
              type="button"
              onClick={() => {
                setEditingProfile(null);
                setModalOpen(true);
              }}
              className="btn-primary"
            >
              <Plus className="h-4 w-4" strokeWidth={1.5} />
              Create profile
            </button>
          }
        />
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {profiles.map((profile) => (
            <div key={profile.id} className="card flex flex-col justify-between p-5">
              <div>
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <h3 className="truncate text-base font-medium text-[var(--text-primary)]">
                        {profile.name}
                      </h3>
                      {profile.is_archived && (
                        <span className="rounded-md border border-border-subtle bg-surface-3 px-2 py-0.5 text-[11px] font-medium text-[var(--text-muted)]">
                          Archived
                        </span>
                      )}
                    </div>
                    <p className="mt-0.5 truncate text-xs text-[var(--text-muted)]">
                      {[profile.organization_name, profile.user_role]
                        .filter(Boolean)
                        .join(" · ") || "Personal profile"}
                    </p>
                  </div>
                  <span className="shrink-0 tabular-nums text-[11px] text-[var(--text-muted)]">
                    {formatRelativeDate(profile.updated_at)}
                  </span>
                </div>

                <p className="mt-3 line-clamp-2 text-sm text-[var(--text-secondary)]">
                  {profile.conversation_objective ||
                    profile.description ||
                    "No conversation objective added yet."}
                </p>

                <div className="mt-3 flex flex-wrap gap-1.5 text-[11px]">
                  <span className="rounded-md border border-border-subtle bg-surface-3 px-2 py-0.5 text-[var(--text-secondary)]">
                    {profile.preferred_language}
                  </span>
                  <span className="rounded-md border border-border-subtle bg-surface-3 px-2 py-0.5 text-[var(--text-secondary)]">
                    {profile.english_complexity.replaceAll("_", " ")}
                  </span>
                  <span className="rounded-md border border-border-subtle bg-surface-3 px-2 py-0.5 text-[var(--text-secondary)]">
                    {profile.response_length}
                  </span>
                </div>
              </div>

              <div className="mt-5 space-y-3 border-t border-border-subtle pt-4">
                <div className="flex flex-wrap gap-2">
                  <Link
                    href={`/knowledge?profileId=${profile.id}`}
                    className="btn-secondary px-2.5 py-1.5 text-xs"
                  >
                    <BookOpen className="h-3.5 w-3.5" strokeWidth={1.5} />
                    Knowledge
                  </Link>
                  <Link
                    href={`/readiness?profileId=${profile.id}`}
                    className="btn-secondary px-2.5 py-1.5 text-xs"
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" strokeWidth={1.5} />
                    Readiness
                  </Link>
                  <Link
                    href={`/prep?profileId=${profile.id}`}
                    className="btn-secondary px-2.5 py-1.5 text-xs"
                  >
                    <MessageSquare className="h-3.5 w-3.5" strokeWidth={1.5} />
                    Prep chat
                  </Link>
                  <Link
                    href={`/live?profileId=${profile.id}`}
                    className="btn-primary px-2.5 py-1.5 text-xs"
                  >
                    <Radio className="h-3.5 w-3.5" strokeWidth={1.5} />
                    Go live
                  </Link>
                </div>

                <div className="flex items-center justify-end gap-1">
                  <button
                    type="button"
                    onClick={() => {
                      setEditingProfile(profile);
                      setModalOpen(true);
                    }}
                    className="btn-ghost px-2 py-1 text-xs"
                  >
                    <Edit3 className="h-3.5 w-3.5" strokeWidth={1.5} />
                    Edit
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDuplicate(profile)}
                    className="btn-ghost px-2 py-1 text-xs"
                  >
                    <Copy className="h-3.5 w-3.5" strokeWidth={1.5} />
                    Duplicate
                  </button>
                  <button
                    type="button"
                    onClick={() => handleToggleArchive(profile)}
                    className="btn-ghost px-2 py-1 text-xs"
                  >
                    {profile.is_archived ? (
                      <>
                        <ArchiveRestore className="h-3.5 w-3.5" strokeWidth={1.5} />
                        Restore
                      </>
                    ) : (
                      <>
                        <Archive className="h-3.5 w-3.5" strokeWidth={1.5} />
                        Archive
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDelete(profile)}
                    className="btn-ghost px-2 py-1 text-xs text-[var(--negative)] hover:bg-[var(--negative-muted)]"
                  >
                    <Trash2 className="h-3.5 w-3.5" strokeWidth={1.5} />
                    Delete
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {modalOpen && (
        <ProfileEditorModal
          initialProfile={editingProfile}
          onClose={() => setModalOpen(false)}
          onSaved={() => {
            invalidateBootstrapCache();
            setModalOpen(false);
            void loadProfiles();
          }}
        />
      )}
    </div>
  );
}
