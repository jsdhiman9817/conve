"use client";

import { useCallback, useEffect, useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  Loader2,
  ShieldCheck,
  Trash2,
  Zap,
} from "lucide-react";
import { ErrorBanner, LoadingState, PageHeader } from "@/components/ui/StateViews";
import { AI_PROVIDER_CATALOG, STT_PROVIDER_CATALOG } from "@/lib/ai/catalog";
import {
  fetchBootstrapData,
  getCachedBootstrapSnapshot,
  invalidateBootstrapCache,
} from "@/lib/cache/client-store";
import type { APIConfigurationPublic } from "@/types/domain";

function previewDetectedProvider(key: string): { id: string; label: string } | null {
  const trimmed = key.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith("AIza")) return { id: "gemini", label: "Google Gemini" };
  if (trimmed.startsWith("sk-ant-")) return { id: "anthropic", label: "Anthropic Claude" };
  if (trimmed.startsWith("nvapi-")) return { id: "nvidia", label: "NVIDIA NIM" };
  if (trimmed.startsWith("gsk_")) return { id: "openai_compatible", label: "Groq (Compatible)" };
  if (trimmed.startsWith("sk-or-")) return { id: "openai_compatible", label: "OpenRouter (Compatible)" };
  if (trimmed.startsWith("sk-")) return { id: "openai", label: "OpenAI" };
  return null;
}

function getProviderDisplayName(category: "ai" | "stt", providerId: string): string {
  if (category === "ai") {
    return (
      AI_PROVIDER_CATALOG.find((p) => p.id === providerId)?.name ?? providerId
    );
  }
  return STT_PROVIDER_CATALOG.find((p) => p.id === providerId)?.name ?? providerId;
}

export default function ApiSettingsPage() {
  const [configs, setConfigs] = useState<APIConfigurationPublic[]>([]);
  const [loading, setLoading] = useState(true);
  const [pageError, setPageError] = useState<string | null>(null);

  // Minimal AI setup form state
  const [aiProvider, setAiProvider] = useState<string>("auto");
  const [aiKey, setAiKey] = useState("");
  const [aiBaseUrl, setAiBaseUrl] = useState("");
  const [aiBusy, setAiBusy] = useState(false);
  const [aiFeedback, setAiFeedback] = useState<{ ok: boolean; text: string } | null>(
    null
  );

  // Minimal STT setup form state
  const [sttProvider, setSttProvider] = useState<string>("browser_speech");
  const [sttKey, setSttKey] = useState("");
  const [sttBusy, setSttBusy] = useState(false);
  const [sttFeedback, setSttFeedback] = useState<{ ok: boolean; text: string } | null>(
    null
  );

  const loadConfigs = useCallback(async (force = false) => {
    const cached = !force ? getCachedBootstrapSnapshot() : null;
    if (cached) {
      setConfigs(cached.configurations);
      setLoading(false);
    } else {
      setLoading(true);
    }
    setPageError(null);
    try {
      const boot = await fetchBootstrapData(force);
      setConfigs(boot.configurations);
    } catch (err) {
      if (!cached) {
        setPageError(
          err instanceof Error ? err.message : "Network error loading API settings."
        );
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadConfigs();
  }, [loadConfigs]);

  const detectedPreview =
    aiProvider === "auto" ? previewDetectedProvider(aiKey) : null;
  const requiresCustomUrl = aiProvider === "openai_compatible";
  const selectedSttMeta = STT_PROVIDER_CATALOG.find((s) => s.id === sttProvider);
  const sttRequiresKey = selectedSttMeta?.requiresKey ?? false;

  const handleConnectAI = async (e: React.FormEvent) => {
    e.preventDefault();
    setAiBusy(true);
    setAiFeedback(null);

    try {
      const res = await fetch("/api/settings/api-keys/connect", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          category: "ai",
          provider: aiProvider,
          apiKey: aiKey.trim() || undefined,
          baseUrl: requiresCustomUrl ? aiBaseUrl.trim() : undefined,
        }),
      });

      const data = (await res.json()) as {
        ok?: boolean;
        provider?: string;
        message?: string;
        configuration?: APIConfigurationPublic;
      };

      if (!data.ok) {
        setAiFeedback({
          ok: false,
          text: data.message || "Provider unavailable.",
        });
        return;
      }

      if (data.configuration) {
        invalidateBootstrapCache();
        setConfigs((prev) => {
          const rest = prev.filter(
            (c) =>
              !(c.category === "ai" && c.provider === data.configuration!.provider)
          );
          return [...rest, data.configuration!];
        });
      }

      setAiKey("");
      setAiBaseUrl("");
      setAiFeedback({
        ok: true,
        text: `${getProviderDisplayName(
          "ai",
          data.provider || aiProvider
        )}: Connected successfully.`,
      });
    } catch (err) {
      setAiFeedback({
        ok: false,
        text: err instanceof Error ? err.message : "Provider unavailable.",
      });
    } finally {
      setAiBusy(false);
    }
  };

  const handleConnectSTT = async (e: React.FormEvent) => {
    e.preventDefault();
    setSttBusy(true);
    setSttFeedback(null);

    try {
      const res = await fetch("/api/settings/api-keys/connect", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          category: "stt",
          provider: sttProvider,
          apiKey: sttRequiresKey ? sttKey.trim() || undefined : undefined,
        }),
      });

      const data = (await res.json()) as {
        ok?: boolean;
        provider?: string;
        message?: string;
        configuration?: APIConfigurationPublic;
      };

      if (!data.ok) {
        setSttFeedback({
          ok: false,
          text: data.message || "Provider unavailable.",
        });
        return;
      }

      if (data.configuration) {
        invalidateBootstrapCache();
        setConfigs((prev) => {
          const rest = prev.filter(
            (c) =>
              !(c.category === "stt" && c.provider === data.configuration!.provider)
          );
          return [...rest, data.configuration!];
        });
      }

      setSttKey("");
      setSttFeedback({
        ok: true,
        text: `${getProviderDisplayName("stt", sttProvider)}: Connected successfully.`,
      });
    } catch (err) {
      setSttFeedback({
        ok: false,
        text: err instanceof Error ? err.message : "Provider unavailable.",
      });
    } finally {
      setSttBusy(false);
    }
  };

  const handleRetestSaved = async (
    category: "ai" | "stt",
    provider: string,
    baseUrl?: string | null
  ) => {
    const setBusy = category === "ai" ? setAiBusy : setSttBusy;
    const setFeedback = category === "ai" ? setAiFeedback : setSttFeedback;
    setBusy(true);
    setFeedback(null);

    try {
      const res = await fetch("/api/settings/api-keys/connect", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          category,
          provider,
          baseUrl: baseUrl || undefined,
        }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        message?: string;
        configuration?: APIConfigurationPublic;
      };

      setFeedback({
        ok: Boolean(data.ok),
        text: `${getProviderDisplayName(category, provider)}: ${
          data.message || "Provider unavailable."
        }`,
      });
      await loadConfigs(true);
    } catch {
      setFeedback({ ok: false, text: "Provider unavailable." });
    } finally {
      setBusy(false);
    }
  };

  const handleRemove = async (category: "ai" | "stt", provider: string) => {
    const res = await fetch("/api/settings/api-keys", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ category, provider }),
    });
    if (res.ok) {
      invalidateBootstrapCache();
      setConfigs((prev) =>
        prev.filter((c) => !(c.category === category && c.provider === provider))
      );
    }
  };

  if (loading) {
    return <LoadingState label="Loading API settings..." />;
  }

  const savedAiConfigs = configs.filter((c) => c.category === "ai");
  const savedSttConfigs = configs.filter((c) => c.category === "stt");

  return (
    <div className="space-y-6">
      <PageHeader
        title="API Settings"
        description="Paste your API key and test the connection. Provider routing and model selection are configured automatically."
      />

      <div className="card-muted flex items-start gap-3 p-4 text-xs text-[var(--text-secondary)]">
        <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-[var(--text-muted)]" strokeWidth={1.5} />
        <p>
          API keys are encrypted on the backend and never exposed to browser JavaScript or stored in{" "}
          <code className="font-mono text-[var(--text-primary)]">localStorage</code>.
          Keys are sent only to your selected provider.
        </p>
      </div>

      {pageError && <ErrorBanner message={pageError} onRetry={loadConfigs} />}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        {/* AI Provider Auto-Setup */}
        <div className="card p-5 space-y-5">
          <div>
            <h2 className="text-base font-medium">AI assistant provider</h2>
            <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
              Enter your API key to validate and select the fastest compatible streaming model.
            </p>
          </div>

          <form onSubmit={handleConnectAI} className="space-y-4">
            <div>
              <label
                htmlFor="ai-provider-select"
                className="mb-1.5 block text-xs font-medium text-[var(--text-secondary)]"
              >
                Provider
              </label>
              <select
                id="ai-provider-select"
                value={aiProvider}
                onChange={(e) => {
                  setAiProvider(e.target.value);
                  setAiFeedback(null);
                }}
                className="input-field"
              >
                <option value="auto">Auto-detect from API key</option>
                {AI_PROVIDER_CATALOG.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <div className="mb-1.5 flex items-center justify-between">
                <label
                  htmlFor="ai-api-key"
                  className="text-xs font-medium text-[var(--text-secondary)]"
                >
                  API key
                </label>
                {detectedPreview && (
                  <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--accent-text)]">
                    <span className="status-dot bg-[var(--accent)]" aria-hidden="true" />
                    Detected: {detectedPreview.label}
                  </span>
                )}
              </div>
              <input
                id="ai-api-key"
                type="password"
                autoComplete="off"
                value={aiKey}
                onChange={(e) => setAiKey(e.target.value)}
                placeholder="Paste your API key"
                className="input-field font-mono text-xs"
              />
            </div>

            {requiresCustomUrl && (
              <div>
                <label
                  htmlFor="ai-base-url"
                  className="mb-1.5 block text-xs font-medium text-[var(--text-secondary)]"
                >
                  Base URL
                </label>
                <input
                  id="ai-base-url"
                  type="url"
                  required
                  value={aiBaseUrl}
                  onChange={(e) => setAiBaseUrl(e.target.value)}
                  placeholder="https://api.groq.com/openai/v1"
                  className="input-field font-mono text-xs"
                />
              </div>
            )}

            {aiFeedback && (
              <div
                role="status"
                className={`flex items-start gap-2 rounded-lg border px-3 py-2.5 text-xs ${
                  aiFeedback.ok
                    ? "border-[var(--positive-border)] bg-[var(--positive-muted)] text-[var(--positive)]"
                    : "border-[var(--negative-border)] bg-[var(--negative-muted)] text-[var(--negative)]"
                }`}
              >
                {aiFeedback.ok ? (
                  <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" strokeWidth={1.5} />
                ) : (
                  <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" strokeWidth={1.5} />
                )}
                <span>{aiFeedback.text}</span>
              </div>
            )}

            <button type="submit" disabled={aiBusy} className="btn-primary w-full">
              {aiBusy ? (
                <Loader2 className="h-4 w-4 animate-spin" strokeWidth={1.5} />
              ) : (
                <Zap className="h-4 w-4" strokeWidth={1.5} />
              )}
              {aiBusy ? "Testing connection" : "Test connection"}
            </button>
          </form>

          {/* Saved AI Providers */}
          <div className="border-t border-border-subtle pt-4 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-xs font-medium text-[var(--text-secondary)]">
                Saved AI connections ({savedAiConfigs.length})
              </h3>
              {savedAiConfigs.filter((c) => c.is_active).length >= 2 ? (
                <span className="inline-flex items-center gap-1 rounded-md border border-[var(--positive-border)] bg-[var(--positive-muted)] px-2 py-0.5 text-[11px] font-medium text-[var(--positive)]">
                  Automatic Failover Ready (
                  {savedAiConfigs
                    .filter((c) => c.is_active)
                    .map((c) => getProviderDisplayName("ai", c.provider))
                    .join(" → ")}
                  )
                </span>
              ) : savedAiConfigs.filter((c) => c.is_active).length === 1 ? (
                <span className="text-[11px] text-[var(--text-muted)]">
                  Tip: Add a 2nd key (NVIDIA / Gemini free) for 0s automatic failover
                </span>
              ) : null}
            </div>
            {savedAiConfigs.length === 0 ? (
              <p className="text-xs text-[var(--text-muted)]">
                No AI provider connected yet.
              </p>
            ) : (
              <div className="space-y-2">
                {savedAiConfigs.map((cfg) => (
                  <div
                    key={cfg.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border-subtle bg-surface-3 px-3 py-2.5"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="truncate text-xs font-medium">
                          {getProviderDisplayName("ai", cfg.provider)}
                        </span>
                        <span
                          className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium ${
                            cfg.last_test_status === "connected"
                              ? "bg-[var(--positive-muted)] text-[var(--positive)]"
                              : "bg-[var(--negative-muted)] text-[var(--negative)]"
                          }`}
                        >
                          {cfg.last_test_status === "connected" ? "Connected" : "Error"}
                        </span>
                      </div>
                      <p className="font-mono text-xs text-[var(--text-muted)]">
                        {cfg.key_preview}
                      </p>
                    </div>

                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={aiBusy}
                        onClick={() =>
                          handleRetestSaved("ai", cfg.provider, cfg.base_url)
                        }
                        className="btn-secondary h-7 px-2.5 text-xs"
                      >
                        Test
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setAiProvider(cfg.provider);
                          setAiBaseUrl(cfg.base_url || "");
                          setAiFeedback(null);
                        }}
                        className="btn-ghost h-7 px-2 text-xs"
                      >
                        Replace
                      </button>
                      <button
                        type="button"
                        onClick={() => handleRemove("ai", cfg.provider)}
                        className="btn-ghost h-7 w-7 p-0 text-[var(--negative)]"
                        aria-label={`Remove ${cfg.provider}`}
                      >
                        <Trash2 className="h-3.5 w-3.5" strokeWidth={1.5} />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Speech Recognition Auto-Setup */}
        <div className="card p-5 space-y-5">
          <div>
            <h2 className="text-base font-medium">Speech recognition provider</h2>
            <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
              Choose how live microphone speech is transcribed, or use Browser Web Speech with no key.
            </p>
          </div>

          <form onSubmit={handleConnectSTT} className="space-y-4">
            <div>
              <label
                htmlFor="stt-provider-select"
                className="mb-1.5 block text-xs font-medium text-[var(--text-secondary)]"
              >
                Provider
              </label>
              <select
                id="stt-provider-select"
                value={sttProvider}
                onChange={(e) => {
                  setSttProvider(e.target.value);
                  setSttFeedback(null);
                }}
                className="input-field"
              >
                {STT_PROVIDER_CATALOG.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>

            {sttRequiresKey ? (
              <div>
                <label
                  htmlFor="stt-api-key"
                  className="mb-1.5 block text-xs font-medium text-[var(--text-secondary)]"
                >
                  API key
                </label>
                <input
                  id="stt-api-key"
                  type="password"
                  autoComplete="off"
                  value={sttKey}
                  onChange={(e) => setSttKey(e.target.value)}
                  placeholder={
                    sttProvider === "groq_whisper"
                      ? "Optional if Groq AI key is connected"
                      : sttProvider.startsWith("openai")
                        ? "Optional if OpenAI is connected"
                        : "Paste your API key"
                  }
                  className="input-field font-mono text-xs"
                />
              </div>
            ) : (
              <div className="rounded-lg border border-border-subtle bg-surface-3 px-3 py-2.5 text-xs text-[var(--text-secondary)]">
                No API key required. Uses your browser&apos;s built-in speech engine.
              </div>
            )}

            {sttFeedback && (
              <div
                role="status"
                className={`flex items-start gap-2 rounded-lg border px-3 py-2.5 text-xs ${
                  sttFeedback.ok
                    ? "border-[var(--positive-border)] bg-[var(--positive-muted)] text-[var(--positive)]"
                    : "border-[var(--negative-border)] bg-[var(--negative-muted)] text-[var(--negative)]"
                }`}
              >
                {sttFeedback.ok ? (
                  <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" strokeWidth={1.5} />
                ) : (
                  <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" strokeWidth={1.5} />
                )}
                <span>{sttFeedback.text}</span>
              </div>
            )}

            <button type="submit" disabled={sttBusy} className="btn-primary w-full">
              {sttBusy ? (
                <Loader2 className="h-4 w-4 animate-spin" strokeWidth={1.5} />
              ) : (
                <Zap className="h-4 w-4" strokeWidth={1.5} />
              )}
              {sttBusy ? "Testing connection" : "Test connection"}
            </button>
          </form>

          {/* Saved STT Providers */}
          <div className="border-t border-border-subtle pt-4 space-y-2.5">
            <h3 className="text-xs font-medium text-[var(--text-secondary)]">
              Saved speech connections ({savedSttConfigs.length})
            </h3>
            {savedSttConfigs.length === 0 ? (
              <p className="text-xs text-[var(--text-muted)]">
                Using Browser Web Speech by default.
              </p>
            ) : (
              <div className="space-y-2">
                {savedSttConfigs.map((cfg) => (
                  <div
                    key={cfg.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border-subtle bg-surface-3 px-3 py-2.5"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="truncate text-xs font-medium">
                          {getProviderDisplayName("stt", cfg.provider)}
                        </span>
                        <span
                          className={`rounded-md px-2 py-0.5 text-[11px] font-medium ${
                            cfg.last_test_status === "connected"
                              ? "bg-[var(--positive-muted)] text-[var(--positive)]"
                              : "bg-[var(--negative-muted)] text-[var(--negative)]"
                          }`}
                        >
                          {cfg.last_test_status === "connected" ? "Connected" : "Error"}
                        </span>
                      </div>
                      <p className="font-mono text-xs text-[var(--text-muted)]">
                        {cfg.key_preview}
                      </p>
                    </div>

                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={sttBusy}
                        onClick={() => handleRetestSaved("stt", cfg.provider)}
                        className="btn-secondary h-7 px-2.5 text-xs"
                      >
                        Test
                      </button>
                      <button
                        type="button"
                        onClick={() => handleRemove("stt", cfg.provider)}
                        className="btn-ghost h-7 w-7 p-0 text-[var(--negative)]"
                        aria-label={`Remove ${cfg.provider}`}
                      >
                        <Trash2 className="h-3.5 w-3.5" strokeWidth={1.5} />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
