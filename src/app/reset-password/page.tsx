"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { CheckCircle2, KeyRound, Loader2 } from "lucide-react";
import { ErrorBanner } from "@/components/ui/StateViews";
import { createClient } from "@/lib/supabase/client";
import { isSupabaseConfigured } from "@/lib/supabase/config";

export default function ResetPasswordPage() {
  const router = useRouter();
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [sessionReady, setSessionReady] = useState(false);
  const [checking, setChecking] = useState(true);
  const [saving, setSaving] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const configured = isSupabaseConfigured();

  useEffect(() => {
    if (!configured) {
      setChecking(false);
      return;
    }

    const supabase = createClient();

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === "PASSWORD_RECOVERY" || Boolean(session)) {
        setSessionReady(true);
        setChecking(false);
      }
    });

    void supabase.auth.getSession().then(({ data }) => {
      if (data.session) {
        setSessionReady(true);
      }
      setChecking(false);
    });

    return () => subscription.unsubscribe();
  }, [configured]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (password.length < 8) {
      setError("Password must be at least 8 characters.");
      return;
    }
    if (password !== confirmPassword) {
      setError("Passwords do not match.");
      return;
    }

    setSaving(true);
    setError(null);

    try {
      const supabase = createClient();
      const { error: updateErr } = await supabase.auth.updateUser({
        password,
      });

      if (updateErr) {
        setError(updateErr.message);
        return;
      }

      setDone(true);
      setTimeout(() => {
        router.push("/");
        router.refresh();
      }, 1200);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to update password."
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-surface-1 px-4 py-12">
      <div className="card w-full max-w-md p-6 sm:p-8">
        <div className="mb-6 flex items-center gap-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-border-strong bg-surface-3 text-[var(--accent-text)]">
            <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" className="h-5 w-5">
              <circle cx="8" cy="12" r="2.25" fill="currentColor" />
              <path
                d="M12.5 8.5a5 5 0 0 1 0 7"
                stroke="currentColor"
                strokeWidth="1.75"
                strokeLinecap="round"
              />
              <path
                d="M16 5.75a8.75 8.75 0 0 1 0 12.5"
                stroke="currentColor"
                strokeWidth="1.75"
                strokeLinecap="round"
              />
            </svg>
          </div>
          <div>
            <h1 className="text-lg font-medium tracking-tight text-[var(--text-primary)]">
              Set a new password
            </h1>
            <p className="text-xs text-[var(--text-secondary)]">
              Choose a strong password for your account
            </p>
          </div>
        </div>

        {error && <ErrorBanner className="mb-4" message={error} />}

        {done ? (
          <div className="flex items-start gap-3 rounded-lg border border-[var(--positive)]/30 bg-[var(--positive-muted)] p-4 text-xs text-[var(--positive)]">
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={1.5} />
            <div>
              <p className="font-medium">Password updated</p>
              <p className="mt-1 text-[var(--text-secondary)]">
                Redirecting you to your workspace...
              </p>
            </div>
          </div>
        ) : checking ? (
          <div className="flex items-center justify-center gap-2 py-8 text-xs text-[var(--text-secondary)]">
            <Loader2 className="h-4 w-4 animate-spin text-[var(--accent-text)]" strokeWidth={1.5} />
            Verifying recovery link...
          </div>
        ) : !sessionReady ? (
          <div className="space-y-4">
            <ErrorBanner message="This password reset link is missing or has expired. Request a new reset email." />
            <Link href="/forgot-password" className="btn-primary w-full">
              Request new reset link
            </Link>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label
                htmlFor="reset-password"
                className="mb-1.5 block text-xs font-medium text-[var(--text-secondary)]"
              >
                New password (min 8 chars)
              </label>
              <input
                id="reset-password"
                type="password"
                required
                minLength={8}
                autoComplete="new-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="At least 8 characters"
                className="input-field"
              />
            </div>

            <div>
              <label
                htmlFor="reset-confirm-password"
                className="mb-1.5 block text-xs font-medium text-[var(--text-secondary)]"
              >
                Confirm new password
              </label>
              <input
                id="reset-confirm-password"
                type="password"
                required
                minLength={8}
                autoComplete="new-password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="Re-enter password"
                className="input-field"
              />
            </div>

            <button type="submit" disabled={saving} className="btn-primary w-full">
              {saving ? (
                <Loader2 className="h-4 w-4 animate-spin" strokeWidth={1.5} />
              ) : (
                <KeyRound className="h-4 w-4" strokeWidth={1.5} />
              )}
              Update password
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
