"use client";

import { useEffect, useState } from "react";
import { CheckCircle2, Loader2, ShieldAlert, Trash2 } from "lucide-react";
import { useTheme } from "@/components/providers/ThemeProvider";
import { ErrorBanner, LoadingState, PageHeader } from "@/components/ui/StateViews";
import { AI_PROVIDER_CATALOG, STT_PROVIDER_CATALOG } from "@/lib/ai/catalog";
import {
  fetchBootstrapData,
  getCachedBootstrapSnapshot,
  invalidateBootstrapCache,
} from "@/lib/cache/client-store";
import type { AIProviderId, STTProviderId, UserSettings } from "@/types/domain";

export default function AppSettingsPage() {
  const { setTheme } = useTheme();
  const [settings, setSettings] = useState<UserSettings | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const cached = getCachedBootstrapSnapshot();
    if (cached?.settings) {
      setSettings(cached.settings);
      setLoading(false);
    }
    const load = async () => {
      try {
        const boot = await fetchBootstrapData();
        setSettings(boot.settings);
      } catch (err) {
        if (!cached) {
          setError(err instanceof Error ? err.message : "Network error loading settings.");
        }
      } finally {
        setLoading(false);
      }
    };
    void load();
  }, []);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!settings) return;
    setSaving(true);
    setError(null);
    setSavedNotice(null);

    try {
      const res = await fetch("/api/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(settings),
      });
      const data = (await res.json()) as { settings?: UserSettings; error?: string };
      if (!res.ok || !data.settings) {
        setError(data.error || "Failed to save settings.");
        return;
      }
      invalidateBootstrapCache();
      setSettings(data.settings);
      setTheme(data.settings.theme);
      setSavedNotice("Application preferences saved.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Network error saving settings.");
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteAllSessions = async () => {
    if (
      !window.confirm(
        "Permanently delete ALL saved live conversation sessions and transcripts?"
      )
    ) {
      return;
    }
    const res = await fetch("/api/live/sessions", { method: "DELETE" });
    if (res.ok) {
      setSavedNotice("All live session history and transcripts deleted.");
    } else {
      setError("Failed to delete session history.");
    }
  };

  if (loading) {
    return <LoadingState label="Loading application settings..." />;
  }

  if (!settings) {
    return <ErrorBanner message={error || "Unable to load settings."} />;
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Application Settings"
        description="Customize appearance, default providers, privacy preferences, and data controls."
      />

      {error && <ErrorBanner message={error} />}
      {savedNotice && (
        <div
          role="status"
          className="flex items-center gap-2 rounded-xl border border-[var(--positive-border)] bg-[var(--positive-muted)] px-4 py-3 text-sm text-[var(--positive)]"
        >
          <CheckCircle2 className="h-4 w-4 shrink-0" strokeWidth={1.5} />
          <span>{savedNotice}</span>
        </div>
      )}

      <form onSubmit={handleSave} className="space-y-6">
        <div className="card p-5 space-y-4">
          <h2 className="text-sm font-medium">Appearance &amp; defaults</h2>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="app-theme" className="mb-1 block text-xs text-[var(--text-secondary)]">
                Color theme
              </label>
              <select
                id="app-theme"
                value={settings.theme}
                onChange={(e) => {
                  const val = e.target.value as "dark" | "light";
                  setSettings({ ...settings, theme: val });
                  setTheme(val);
                }}
                className="input-field"
              >
                <option value="dark">Dark (Graphite)</option>
                <option value="light">Light</option>
              </select>
            </div>

            <div>
              <label htmlFor="app-stt" className="mb-1 block text-xs text-[var(--text-secondary)]">
                Default speech recognition provider
              </label>
              <select
                id="app-stt"
                value={settings.default_stt_provider || "browser_speech"}
                onChange={(e) =>
                  setSettings({
                    ...settings,
                    default_stt_provider: e.target.value as STTProviderId,
                  })
                }
                className="input-field"
              >
                {STT_PROVIDER_CATALOG.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="app-ai" className="mb-1 block text-xs text-[var(--text-secondary)]">
                Default AI provider
              </label>
              <select
                id="app-ai"
                value={settings.default_ai_provider || ""}
                onChange={(e) =>
                  setSettings({
                    ...settings,
                    default_ai_provider: (e.target.value || null) as AIProviderId | null,
                  })
                }
                className="input-field"
              >
                <option value="">Auto-select active provider</option>
                {AI_PROVIDER_CATALOG.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="app-lang" className="mb-1 block text-xs text-[var(--text-secondary)]">
                Default input language
              </label>
              <select
                id="app-lang"
                value={settings.default_input_language}
                onChange={(e) =>
                  setSettings({ ...settings, default_input_language: e.target.value })
                }
                className="input-field"
              >
                <option value="en-US">English (US)</option>
                <option value="en-IN">English (India)</option>
                <option value="hi-IN">Hindi (hi-IN)</option>
                <option value="multi">Multilingual (Deepgram)</option>
              </select>
            </div>
          </div>
        </div>

        <div className="card p-5 space-y-4">
          <h2 className="text-sm font-medium">Privacy &amp; live room behavior</h2>
          <div className="space-y-3">
            <label className="flex items-start gap-3 text-sm cursor-pointer">
              <input
                type="checkbox"
                checked={settings.save_transcripts}
                onChange={(e) =>
                  setSettings({ ...settings, save_transcripts: e.target.checked })
                }
                className="mt-1 h-4 w-4 rounded border-border-strong bg-surface-3"
              />
              <div>
                <p className="font-medium">Save live transcripts to Session History</p>
                <p className="text-xs text-[var(--text-secondary)]">
                  Raw audio is never stored by default. Disable this if you prefer
                  ephemeral sessions with zero transcript persistence.
                </p>
              </div>
            </label>

            <label className="flex items-start gap-3 text-sm cursor-pointer">
              <input
                type="checkbox"
                checked={settings.show_consent_notice}
                onChange={(e) =>
                  setSettings({ ...settings, show_consent_notice: e.target.checked })
                }
                className="mt-1 h-4 w-4 rounded border-border-strong bg-surface-3"
              />
              <div>
                <p className="font-medium">Show participant consent reminder</p>
                <p className="text-xs text-[var(--text-secondary)]">
                  Displays a clear notice in the Live Room reminding you to inform
                  participants when live transcription is active.
                </p>
              </div>
            </label>

            <label className="flex items-start gap-3 text-sm cursor-pointer">
              <input
                type="checkbox"
                checked={settings.auto_scroll_transcript}
                onChange={(e) =>
                  setSettings({ ...settings, auto_scroll_transcript: e.target.checked })
                }
                className="mt-1 h-4 w-4 rounded border-border-strong bg-surface-3"
              />
              <div>
                <p className="font-medium">Auto-scroll live transcript</p>
                <p className="text-xs text-[var(--text-secondary)]">
                  Automatically keep the newest spoken words visible during active
                  sessions.
                </p>
              </div>
            </label>
          </div>
        </div>

        <div className="card-muted p-5 space-y-2 text-xs text-[var(--text-secondary)]">
          <p className="font-medium text-[var(--text-primary)]">
            Third-party data processing disclosure
          </p>
          <ul className="list-disc space-y-1 pl-4">
            <li>
              <strong className="font-medium text-[var(--text-primary)]">Audio streams</strong>{" "}
              are transmitted only while listening is active and sent to your selected speech recognition provider.
            </li>
            <li>
              <strong className="font-medium text-[var(--text-primary)]">Transcripts, profile context, and document excerpts</strong>{" "}
              are sent to your selected AI provider solely to generate preparation and live responses.
            </li>
          </ul>
        </div>

        <div className="flex justify-end">
          <button type="submit" disabled={saving} className="btn-primary">
            {saving && <Loader2 className="h-4 w-4 animate-spin" strokeWidth={1.5} />}
            Save settings
          </button>
        </div>
      </form>

      <div className="card border-[var(--negative-border)] p-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-3">
            <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-[var(--negative)]" strokeWidth={1.5} />
            <div>
              <h3 className="text-sm font-medium text-[var(--negative)]">
                Delete all session data
              </h3>
              <p className="text-xs text-[var(--text-secondary)]">
                Permanently remove all saved live sessions, transcripts, and AI suggestions from your account.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleDeleteAllSessions}
            className="btn-secondary border-[var(--negative-border)] text-[var(--negative)] hover:bg-[var(--negative-muted)]"
          >
            <Trash2 className="h-4 w-4" strokeWidth={1.5} />
            Delete all sessions
          </button>
        </div>
      </div>
    </div>
  );
}
