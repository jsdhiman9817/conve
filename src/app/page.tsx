import Link from "next/link";
import {
  AlertTriangle,
  ArrowRight,
  BookOpen,
  CheckCircle2,
  KeyRound,
  MessageSquare,
  Mic,
  Plus,
  Radio,
  Users,
} from "lucide-react";
import { PageHeader } from "@/components/ui/StateViews";
import { getAuthenticatedContext } from "@/lib/supabase/server";
import { formatRelativeDate } from "@/lib/utils";

export const dynamic = "force-dynamic";

export default async function OverviewPage() {
  const { supabase, user, configured } = await getAuthenticatedContext();

  if (!configured || !supabase) {
    return (
      <div>
        <PageHeader
          title="AI Live Conversation Copilot"
          description="Setup required to connect Supabase Authentication, PostgreSQL, and pgvector."
        />
        <div className="card p-6 space-y-4">
          <div className="flex items-start gap-3">
            <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-400" />
            <div>
              <h2 className="text-base font-medium">Environment Configuration Needed</h2>
              <p className="mt-1 text-sm text-[var(--text-secondary)]">
                Copy <code className="rounded bg-surface-2 px-1.5 py-0.5">.env.example</code> to{" "}
                <code className="rounded bg-surface-2 px-1.5 py-0.5">.env.local</code>, add
                your Supabase credentials and <code className="rounded bg-surface-2 px-1.5 py-0.5">APP_ENCRYPTION_KEY</code>,
                and run <code className="rounded bg-surface-2 px-1.5 py-0.5">supabase/migrations/0001_initial_schema.sql</code>.
              </p>
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (!user) {
    return (
      <div className="py-10 text-center">
        <p className="text-sm text-[var(--text-secondary)]">
          Please <Link href="/login" className="text-accent underline">sign in</Link> to continue.
        </p>
      </div>
    );
  }

  const [
    { data: profiles },
    { data: recentSessions },
    { data: apiConfigs },
    { data: settings },
  ] = await Promise.all([
    supabase
      .from("ai_profiles")
      .select("id, name, organization_name, conversation_objective, last_used_at, updated_at")
      .eq("user_id", user.id)
      .eq("is_archived", false)
      .order("last_used_at", { ascending: false, nullsFirst: false })
      .order("updated_at", { ascending: false })
      .limit(6),
    supabase
      .from("live_sessions")
      .select("id, title, status, started_at, stt_provider, ai_provider, ai_model")
      .eq("user_id", user.id)
      .order("started_at", { ascending: false })
      .limit(5),
    supabase
      .from("api_configurations")
      .select("category, provider, default_model, last_test_status, is_active")
      .eq("user_id", user.id)
      .eq("is_active", true),
    supabase
      .from("user_settings")
      .select("default_stt_provider, default_input_language")
      .eq("user_id", user.id)
      .maybeSingle(),
  ]);

  const profileList = profiles ?? [];
  const sessionList = recentSessions ?? [];
  const configList = apiConfigs ?? [];
  const aiConfigs = configList.filter((c) => c.category === "ai");
  const sttConfigs = configList.filter((c) => c.category === "stt");
  const connectedAi = aiConfigs.find((c) => c.last_test_status === "connected");

  return (
    <div className="space-y-6">
      <PageHeader
        title="Overview"
        description="Prepare your context, practice responses, and launch your real-time conversation copilot."
        actions={
          <>
            <Link href="/profiles?new=1" className="btn-secondary">
              <Plus className="h-4 w-4" />
              New Profile
            </Link>
            <Link href="/live" className="btn-primary">
              <Radio className="h-4 w-4" />
              Start Live Session
            </Link>
          </>
        }
      />

      {/* Top Metrics & Status Row */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="card p-4">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-[var(--text-secondary)]">
              Saved AI Profiles
            </span>
            <Users className="h-4 w-4 text-accent" />
          </div>
          <p className="mt-2 text-2xl font-semibold">{profileList.length}</p>
          <Link
            href="/profiles"
            className="mt-2 inline-flex items-center gap-1 text-xs text-accent hover:underline"
          >
            Manage profiles <ArrowRight className="h-3 w-3" />
          </Link>
        </div>

        <div className="card p-4">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-[var(--text-secondary)]">
              AI Connection Status
            </span>
            <KeyRound className="h-4 w-4 text-accent" />
          </div>
          <div className="mt-2 flex items-center gap-2">
            {connectedAi ? (
              <>
                <span className="h-2 w-2 rounded-full bg-emerald-400" />
                <span className="text-sm font-semibold capitalize">
                  {connectedAi.provider.replace("_", " ")}
                </span>
              </>
            ) : aiConfigs.length > 0 ? (
              <>
                <span className="h-2 w-2 rounded-full bg-amber-400" />
                <span className="text-sm font-semibold">Saved (Untested)</span>
              </>
            ) : (
              <>
                <span className="h-2 w-2 rounded-full bg-rose-400" />
                <span className="text-sm font-semibold">Not configured</span>
              </>
            )}
          </div>
          <Link
            href="/settings/api"
            className="mt-2 inline-flex items-center gap-1 text-xs text-accent hover:underline"
          >
            Configure API keys <ArrowRight className="h-3 w-3" />
          </Link>
        </div>

        <div className="card p-4">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-[var(--text-secondary)]">
              Speech Recognition
            </span>
            <Mic className="h-4 w-4 text-accent" />
          </div>
          <p className="mt-2 truncate text-sm font-semibold">
            {sttConfigs[0]?.provider
              ? sttConfigs[0].provider.replace("_", " ")
              : settings?.default_stt_provider?.replace("_", " ") || "Browser Web Speech"}
          </p>
          <p className="mt-2 text-xs text-[var(--text-muted)]">
            Input: {settings?.default_input_language || "en-US"}
          </p>
        </div>

        <div className="card p-4">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-[var(--text-secondary)]">
              Recent Live Sessions
            </span>
            <Radio className="h-4 w-4 text-accent" />
          </div>
          <p className="mt-2 text-2xl font-semibold">{sessionList.length}</p>
          <Link
            href="/history"
            className="mt-2 inline-flex items-center gap-1 text-xs text-accent hover:underline"
          >
            View session history <ArrowRight className="h-3 w-3" />
          </Link>
        </div>
      </div>

      {/* Quick Workflow Cards */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        <Link
          href="/knowledge"
          className="card p-5 hover:border-border-strong transition-colors"
        >
          <BookOpen className="h-5 w-5 text-accent" />
          <h3 className="mt-3 text-sm font-semibold">1. Knowledge Base</h3>
          <p className="mt-1 text-xs text-[var(--text-secondary)]">
            Upload PDF/DOCX/MD decks and organize confirmed facts vs. unverified notes.
          </p>
        </Link>

        <Link
          href="/prep"
          className="card p-5 hover:border-border-strong transition-colors"
        >
          <MessageSquare className="h-5 w-5 text-accent" />
          <h3 className="mt-3 text-sm font-semibold">2. Preparation &amp; Mock Practice</h3>
          <p className="mt-1 text-xs text-[var(--text-secondary)]">
            Ask unlimited prep questions, run a readiness check, and rehearse with AI role-play.
          </p>
        </Link>

        <Link
          href="/live"
          className="card p-5 hover:border-border-strong transition-colors"
        >
          <CheckCircle2 className="h-5 w-5 text-accent" />
          <h3 className="mt-3 text-sm font-semibold">3. Live Conversation Room</h3>
          <p className="mt-1 text-xs text-[var(--text-secondary)]">
            Stream live microphone audio, see real-time transcripts, and get truthful spoken suggestions.
          </p>
        </Link>
      </div>

      {/* Profiles & Recent Sessions Split */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <div className="card p-5">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="text-sm font-semibold">Recently Used Profiles</h2>
            <Link href="/profiles" className="text-xs text-accent hover:underline">
              All profiles
            </Link>
          </div>
          {profileList.length === 0 ? (
            <div className="rounded-lg border border-dashed border-border-subtle p-6 text-center">
              <p className="text-sm text-[var(--text-secondary)]">
                No AI profiles created yet.
              </p>
              <Link href="/profiles?new=1" className="btn-primary mt-3">
                Create your first profile
              </Link>
            </div>
          ) : (
            <div className="space-y-2.5">
              {profileList.map((p) => (
                <div
                  key={p.id}
                  className="flex items-center justify-between gap-3 rounded-lg border border-border-subtle bg-surface-2 px-3.5 py-2.5"
                >
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium">{p.name}</p>
                    <p className="truncate text-xs text-[var(--text-muted)]">
                      {p.organization_name || p.conversation_objective || "General profile"} ·{" "}
                      {formatRelativeDate(p.last_used_at || p.updated_at)}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <Link
                      href={`/prep?profileId=${p.id}`}
                      className="btn-ghost px-2.5 py-1 text-xs"
                    >
                      Prep
                    </Link>
                    <Link
                      href={`/live?profileId=${p.id}`}
                      className="btn-secondary px-2.5 py-1 text-xs"
                    >
                      Go Live
                    </Link>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="card p-5">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="text-sm font-semibold">Recent Conversations</h2>
            <Link href="/history" className="text-xs text-accent hover:underline">
              View all
            </Link>
          </div>
          {sessionList.length === 0 ? (
            <div className="rounded-lg border border-dashed border-border-subtle p-6 text-center">
              <p className="text-sm text-[var(--text-secondary)]">
                No live conversation sessions recorded yet.
              </p>
              <Link href="/live" className="btn-secondary mt-3">
                Open Live Room
              </Link>
            </div>
          ) : (
            <div className="space-y-2.5">
              {sessionList.map((s) => (
                <Link
                  key={s.id}
                  href={`/history?sessionId=${s.id}`}
                  className="flex items-center justify-between gap-3 rounded-lg border border-border-subtle bg-surface-2 px-3.5 py-2.5 hover:border-border-strong transition-colors"
                >
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium">{s.title}</p>
                    <p className="truncate text-xs text-[var(--text-muted)]">
                      {s.stt_provider} · {s.ai_model} · {formatRelativeDate(s.started_at)}
                    </p>
                  </div>
                  <span
                    className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-medium ${
                      s.status === "active"
                        ? "bg-emerald-500/15 text-emerald-400"
                        : "bg-surface-3 text-[var(--text-secondary)]"
                    }`}
                  >
                    {s.status}
                  </span>
                </Link>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
