"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  CheckCircle2,
  Circle,
  Loader2,
  Plus,
  RefreshCw,
  ShieldAlert,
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
import type { AIProfile, ReadinessReport } from "@/types/domain";

export default function ReadinessPage() {
  const [profiles, setProfiles] = useState<AIProfile[]>([]);
  const [selectedProfileId, setSelectedProfileId] = useState("");
  const [report, setReport] = useState<ReadinessReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [analyzing, setAnalyzing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Quick-resolve fact form
  const [resolvingItemId, setResolvingItemId] = useState<string | null>(null);
  const [factContent, setFactContent] = useState("");
  const [savingResolution, setSavingResolution] = useState(false);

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

  const loadReport = useCallback(async () => {
    if (!selectedProfileId) return;
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/readiness?profileId=${selectedProfileId}`);
      const data = (await res.json()) as {
        report?: ReadinessReport | null;
        error?: string;
      };
      if (!res.ok) throw new Error(data.error || "Failed to load readiness report.");
      setReport(data.report ?? null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load readiness report.");
    } finally {
      setLoading(false);
    }
  }, [selectedProfileId]);

  useEffect(() => {
    void loadReport();
  }, [loadReport]);

  const runReadinessCheck = async () => {
    if (!selectedProfileId) return;
    setAnalyzing(true);
    setError(null);
    try {
      const res = await fetch("/api/readiness", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ profileId: selectedProfileId }),
      });
      const data = (await res.json()) as {
        report?: ReadinessReport;
        error?: string;
      };
      if (!res.ok || !data.report) {
        setError(data.error || "Readiness analysis failed.");
        return;
      }
      setReport(data.report);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Network error running analysis.");
    } finally {
      setAnalyzing(false);
    }
  };

  const toggleItem = async (itemId: string, resolved: boolean) => {
    if (!report) return;
    const res = await fetch("/api/readiness", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ reportId: report.id, itemId, resolved }),
    });
    const data = (await res.json()) as { report?: ReadinessReport };
    if (res.ok && data.report) {
      setReport(data.report);
    }
  };

  const resolveAndSaveFact = async (itemTitle: string, itemId: string) => {
    if (!report || !selectedProfileId || !factContent.trim()) return;
    setSavingResolution(true);
    setError(null);
    try {
      const itemRes = await fetch("/api/knowledge/items", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          profileId: selectedProfileId,
          itemType: "fact",
          classification: "confirmed_fact",
          title: itemTitle,
          content: factContent.trim(),
        }),
      });
      if (!itemRes.ok) {
        const err = (await itemRes.json()) as { error?: string };
        throw new Error(err.error || "Failed to save confirmed fact.");
      }

      const patchRes = await fetch("/api/readiness", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          reportId: report.id,
          itemId,
          resolved: true,
          resolutionNote: factContent.trim(),
        }),
      });
      const patchData = (await patchRes.json()) as { report?: ReadinessReport };
      if (patchRes.ok && patchData.report) {
        setReport(patchData.report);
      }
      setResolvingItemId(null);
      setFactContent("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save resolution.");
    } finally {
      setSavingResolution(false);
    }
  };

  const statusBadge = (status: ReadinessReport["status"]) => {
    if (status === "ready") {
      return (
        <span className="inline-flex items-center gap-1.5 rounded-md bg-[var(--positive-muted)] px-2.5 py-1 text-xs font-medium text-[var(--positive)]">
          <CheckCircle2 className="h-3.5 w-3.5" strokeWidth={1.5} />
          Ready for live conversation
        </span>
      );
    }
    if (status === "needs_verification") {
      return (
        <span className="inline-flex items-center gap-1.5 rounded-md bg-[var(--warning-muted)] px-2.5 py-1 text-xs font-medium text-[var(--warning)]">
          <AlertTriangle className="h-3.5 w-3.5" strokeWidth={1.5} />
          Needs verification
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1.5 rounded-md bg-[var(--negative-muted)] px-2.5 py-1 text-xs font-medium text-[var(--negative)]">
        <ShieldAlert className="h-3.5 w-3.5" strokeWidth={1.5} />
        Incomplete information
      </span>
    );
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Knowledge Readiness Check"
        description="Audit your profile for missing facts, contradictions, unverified claims, and likely objections before going live."
        actions={
          <>
            <select
              aria-label="Select AI profile"
              value={selectedProfileId}
              onChange={(e) => setSelectedProfileId(e.target.value)}
              className="input-field w-56"
            >
              {profiles.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
            <button
              type="button"
              disabled={!selectedProfileId || analyzing}
              onClick={runReadinessCheck}
              className="btn-primary"
            >
              {analyzing ? (
                <Loader2 className="h-4 w-4 animate-spin" strokeWidth={1.5} />
              ) : (
                <RefreshCw className="h-4 w-4" strokeWidth={1.5} />
              )}
              {analyzing ? "Analyzing" : "Run readiness check"}
            </button>
          </>
        }
      />

      {error && <ErrorBanner message={error} onRetry={loadReport} />}

      {!selectedProfileId && !loading ? (
        <EmptyState
          icon={CheckCircle2}
          title="No AI profile selected"
          description="Create an AI profile first to verify its readiness before a live conversation."
          action={
            <Link href="/profiles?new=1" className="btn-primary">
              Create profile
            </Link>
          }
        />
      ) : loading ? (
        <LoadingState label="Loading readiness report" />
      ) : !report ? (
        <EmptyState
          icon={CheckCircle2}
          title="No readiness check run yet"
          description="Run a readiness check to inspect missing details, unverified claims, and possible objections."
          action={
            <button
              type="button"
              onClick={runReadinessCheck}
              disabled={analyzing}
              className="btn-primary"
            >
              {analyzing && <Loader2 className="h-4 w-4 animate-spin" strokeWidth={1.5} />}
              Run readiness check
            </button>
          }
        />
      ) : (
        <div className="space-y-6">
          {/* Score Summary Card */}
          <div className="card flex flex-col gap-4 p-6 sm:flex-row sm:items-center sm:justify-between">
            <div className="space-y-2">
              <div className="flex flex-wrap items-center gap-3">
                {statusBadge(report.status)}
                <span className="font-mono text-xs tabular-nums text-[var(--text-muted)]">
                  Score: {report.readiness_score}/100
                </span>
              </div>
              <p className="max-w-2xl text-sm text-[var(--text-secondary)]">
                {report.summary}
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-3">
              <div className="flex h-16 w-16 items-center justify-center rounded-xl border border-border-strong bg-surface-3 font-mono text-xl font-medium tabular-nums">
                {report.readiness_score}%
              </div>
            </div>
          </div>

          {/* Checklist Items */}
          <div className="space-y-3">
            <h2 className="text-sm font-medium tabular-nums">
              Preparation checklist ({report.checklist.filter((c) => c.resolved).length}/
              {report.checklist.length} resolved)
            </h2>

            {report.checklist.map((item) => (
              <div
                key={item.id}
                className={`card p-4 transition-opacity duration-150 ${
                  item.resolved ? "opacity-65" : ""
                }`}
              >
                <div className="flex items-start justify-between gap-3">
                  <button
                    type="button"
                    onClick={() => toggleItem(item.id, !item.resolved)}
                    className="mt-0.5 shrink-0 text-[var(--text-secondary)]"
                    aria-label={item.resolved ? "Mark unresolved" : "Mark resolved"}
                  >
                    {item.resolved ? (
                      <CheckCircle2 className="h-5 w-5 text-[var(--positive)]" strokeWidth={1.5} />
                    ) : (
                      <Circle className="h-5 w-5 text-[var(--text-muted)]" strokeWidth={1.5} />
                    )}
                  </button>

                  <div className="min-w-0 flex-1 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`text-sm font-medium ${
                          item.resolved ? "line-through text-[var(--text-muted)]" : ""
                        }`}
                      >
                        {item.title}
                      </span>
                      <span
                        className={`rounded-md px-2 py-0.5 text-xs font-medium capitalize ${
                          item.severity === "high"
                            ? "bg-[var(--negative-muted)] text-[var(--negative)]"
                            : item.severity === "medium"
                              ? "bg-[var(--warning-muted)] text-[var(--warning)]"
                              : "bg-surface-3 text-[var(--text-secondary)]"
                        }`}
                      >
                        {item.severity}
                      </span>
                      <span className="rounded-md bg-surface-3 px-2 py-0.5 text-xs text-[var(--text-muted)]">
                        {item.category.replace("_", " ")}
                      </span>
                    </div>

                    <p className="text-xs text-[var(--text-secondary)]">
                      {item.description}
                    </p>
                    <p className="text-xs text-accent">
                      Recommended: {item.suggested_action}
                    </p>

                    {!item.resolved && resolvingItemId !== item.id && (
                      <div className="pt-1">
                        <button
                          type="button"
                          onClick={() => {
                            setResolvingItemId(item.id);
                            setFactContent("");
                          }}
                          className="btn-secondary py-1 px-2.5 text-xs"
                        >
                          <Plus className="h-3.5 w-3.5" />
                          Add Confirmed Fact to Resolve
                        </button>
                      </div>
                    )}

                    {resolvingItemId === item.id && (
                      <div className="mt-2 space-y-2 rounded-lg border border-border-subtle bg-surface-2 p-3">
                        <textarea
                          rows={2}
                          value={factContent}
                          onChange={(e) => setFactContent(e.target.value)}
                          placeholder="Enter the verified fact or approved response to save directly into this profile's Knowledge Base..."
                          className="input-field text-xs"
                        />
                        <div className="flex justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => setResolvingItemId(null)}
                            className="btn-ghost py-1 text-xs"
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            disabled={savingResolution || !factContent.trim()}
                            onClick={() => resolveAndSaveFact(item.title, item.id)}
                            className="btn-primary py-1 text-xs"
                          >
                            {savingResolution && (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            )}
                            Save Fact &amp; Mark Resolved
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
