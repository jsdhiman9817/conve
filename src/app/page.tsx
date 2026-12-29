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
            <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-[var(--warning)]" strokeWidth={1.5} />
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
        description="Prepare your context, rehearse answers, and launch a real-time conversation session."
        actions={
          <>
            <Link href="/profiles?new=1" className="btn-secondary">
              <Plus className="h-4 w-4" strokeWidth={1.5} />
              New profile
            </Link>
            <Link href="/live" className="btn-primary">
              <Radio className="h-4 w-4" strokeWidth={1.5} />
              Start live session
            </Link>
          </>
        }
      />

      {/* Top Metrics & Status Row */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="card p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs text-[var(--text-secondary)]">
              Saved profiles
            </span>
            <Users className="h-4 w-4 text-[var(--text-muted)]" strokeWidth={1.5} />
          </div>
          <p className="mt-3 font-mono text-[28px] font-medium leading-none tabular-nums">
            {profileList.length}
          </p>
          <Link
            href="/profiles"
            className="mt-3 inline-flex items-center gap-1 text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors duration-150"
          >
            Manage profiles <ArrowRight className="h-3.5 w-3.5" strokeWidth={1.5} />
          </Link>
        </div>

        <div className="card p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs text-[var(--text-secondary)]">
              AI provider
            </span>
            <KeyRound className="h-4 w-4 text-[var(--text-muted)]" strokeWidth={1.5} />
          </div>
          <div className="mt-3 flex items-center gap-2">
            {connectedAi ? (
              <>
                <span className="status-dot bg-[var(--positive)]" aria-hidden="true" />
                <span className="text-sm font-medium capitalize">
                  {connectedAi.provider.replace("_", " ")}
                </span>
              </>
            ) : aiConfigs.length > 0 ? (
              <>
                <span className="status-dot bg-[var(--warning)]" aria-hidden="true" />
                <span className="text-sm font-medium">Saved (untested)</span>
              </>
            ) : (
              <>
                <span className="status-dot bg-[var(--negative)]" aria-hidden="true" />
                <span className="text-sm font-medium">Not configured</span>
              </>
            )}
          </div>
          <Link
            href="/settings/api"
            className="mt-3 inline-flex items-center gap-1 text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors duration-150"
          >
            Configure keys <ArrowRight className="h-3.5 w-3.5" strokeWidth={1.5} />
          </Link>
        </div>

        <div className="card p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs text-[var(--text-secondary)]">
              Speech engine
            </span>
            <Mic className="h-4 w-4 text-[var(--text-muted)]" strokeWidth={1.5} />
          </div>
          <p className="mt-3 truncate text-sm font-medium capitalize">
            {sttConfigs[0]?.provider
              ? sttConfigs[0].provider.replace("_", " ")
              : settings?.default_stt_provider?.replace("_", " ") || "Browser web speech"}
          </p>
          <p className="mt-3 font-mono text-xs text-[var(--text-muted)]">
            Input: {settings?.default_input_language || "en-US"}
          </p>
        </div>

        <div className="card p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs text-[var(--text-secondary)]">
              Recent sessions
            </span>
            <Radio className="h-4 w-4 text-[var(--text-muted)]" strokeWidth={1.5} />
          </div>
          <p className="mt-3 font-mono text-[28px] font-medium leading-none tabular-nums">
            {sessionList.length}
          </p>
          <Link
            href="/history"
            className="mt-3 inline-flex items-center gap-1 text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors duration-150"
          >
            View history <ArrowRight className="h-3.5 w-3.5" strokeWidth={1.5} />
          </Link>
        </div>
      </div>

      {/* Quick Workflow Cards */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        <Link
          href="/knowledge"
          className="card p-5 hover:border-border-strong transition-colors duration-150"
        >
          <div className="flex items-center justify-between">
            <BookOpen className="h-4 w-4 text-[var(--text-secondary)]" strokeWidth={1.5} />
            <span className="font-mono text-xs text-[var(--text-muted)]">01</span>
          </div>
          <h2 className="mt-3 text-sm font-medium">Knowledge base</h2>
          <p className="mt-1 text-xs leading-relaxed text-[var(--text-secondary)]">
            Upload PDF, DOCX, or Markdown decks and separate confirmed facts from working notes.
          </p>
        </Link>

        <Link
          href="/prep"
          className="card p-5 hover:border-border-strong transition-colors duration-150"
        >
          <div className="flex items-center justify-between">
            <MessageSquare className="h-4 w-4 text-[var(--text-secondary)]" strokeWidth={1.5} />
            <span className="font-mono text-xs text-[var(--text-muted)]">02</span>
          </div>
          <h2 className="mt-3 text-sm font-medium">Preparation and practice</h2>
          <p className="mt-1 text-xs leading-relaxed text-[var(--text-secondary)]">
            Run a readiness audit, test tough questions, and rehearse with the AI interviewer.
          </p>
        </Link>

        <Link
          href="/live"
          className="card p-5 hover:border-border-strong transition-colors duration-150"
        >
          <div className="flex items-center justify-between">
            <CheckCircle2 className="h-4 w-4 text-[var(--accent-text)]" strokeWidth={1.5} />
            <span className="font-mono text-xs text-[var(--text-muted)]">03</span>
          </div>
          <h2 className="mt-3 text-sm font-medium">Live conversation room</h2>
          <p className="mt-1 text-xs leading-relaxed text-[var(--text-secondary)]">
            Stream live audio, follow real-time transcripts, and surface profile-grounded phrasing.
          </p>
        </Link>
      </div>

      {/* Profiles & Recent Sessions Split */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <div className="card p-5">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="text-sm font-medium">Recently used profiles</h2>
            <Link href="/profiles" className="text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)]">
              All profiles
            </Link>
          </div>
          {profileList.length === 0 ? (
            <div className="rounded-lg border border-dashed border-border-subtle p-6 text-center">
              <p className="text-sm text-[var(--text-secondary)]">
                No AI profiles created yet.
              </p>
              <Link href="/profiles?new=1" className="btn-primary mt-3">
                Create profile
              </Link>
            </div>
          ) : (
            <div className="space-y-2">
              {profileList.map((p) => (
                <div
                  key={p.id}
                  className="flex items-center justify-between gap-3 rounded-lg border border-border-subtle bg-surface-3 px-3.5 py-2.5"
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
                      Go live
                    </Link>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="card p-5">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="text-sm font-medium">Recent conversations</h2>
            <Link href="/history" className="text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)]">
              View all
            </Link>
          </div>
          {sessionList.length === 0 ? (
            <div className="rounded-lg border border-dashed border-border-subtle p-6 text-center">
              <p className="text-sm text-[var(--text-secondary)]">
                No live sessions recorded yet.
              </p>
              <Link href="/live" className="btn-secondary mt-3">
                Open live room
              </Link>
            </div>
          ) : (
            <div className="space-y-2">
              {sessionList.map((s) => (
                <Link
                  key={s.id}
                  href={`/history?sessionId=${s.id}`}
                  className="flex items-center justify-between gap-3 rounded-lg border border-border-subtle bg-surface-3 px-3.5 py-2.5 hover:border-border-strong transition-colors duration-150"
                >
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium">{s.title}</p>
                    <p className="truncate font-mono text-xs text-[var(--text-muted)]">
                      {s.stt_provider} · {s.ai_model} · {formatRelativeDate(s.started_at)}
                    </p>
                  </div>
                  <span
                    className={`inline-flex shrink-0 items-center gap-1.5 rounded-md px-2 py-0.5 text-xs ${
                      s.status === "active"
                        ? "bg-[var(--positive-muted)] text-[var(--positive)]"
                        : "bg-surface-2 text-[var(--text-secondary)]"
                    }`}
                  >
                    <span
                      className={`status-dot ${
                        s.status === "active" ? "bg-[var(--positive)]" : "bg-[var(--text-muted)]"
                      }`}
                      aria-hidden="true"
                    />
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
