"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowLeft, CheckCircle2, Loader2, Mail } from "lucide-react";
import { ErrorBanner } from "@/components/ui/StateViews";
import { createClient } from "@/lib/supabase/client";
import { isSupabaseConfigured } from "@/lib/supabase/config";

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState("");
  const [loading, setLoading] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const configured = isSupabaseConfigured();

  useEffect(() => {
    const errParam = new URLSearchParams(window.location.search).get("error");
    if (errParam === "invalid_or_expired_link") {
      setError("Your password reset link was invalid or expired. Please request a new one.");
    }
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!configured) {
      setError("Supabase environment variables are not configured yet.");
      return;
    }

    setLoading(true);
    setError(null);

    try {
      const supabase = createClient();
      const redirectTo = `${window.location.origin}/auth/callback?next=/reset-password`;
      const { error: resetError } = await supabase.auth.resetPasswordForEmail(
        email.trim(),
        { redirectTo }
      );

      if (resetError) {
        setError(resetError.message);
        return;
      }

      setSent(true);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Unable to send password reset email."
      );
    } finally {
      setLoading(false);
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
              Reset your password
            </h1>
            <p className="text-xs text-[var(--text-secondary)]">
              We&apos;ll email a recovery link to your account
            </p>
          </div>
        </div>

        {error && <ErrorBanner className="mb-4" message={error} />}

        {sent ? (
          <div className="space-y-4">
            <div className="flex items-start gap-3 rounded-lg border border-[var(--positive)]/30 bg-[var(--positive-muted)] p-4 text-xs text-[var(--positive)]">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={1.5} />
              <div>
                <p className="font-medium">Reset link sent</p>
                <p className="mt-1 leading-relaxed text-[var(--text-secondary)]">
                  Check your inbox (and spam folder) for{" "}
                  <strong>{email.trim()}</strong>. Click the link inside to
                  choose a new password.
                </p>
              </div>
            </div>

            <Link href="/login" className="btn-secondary w-full">
              <ArrowLeft className="h-4 w-4" strokeWidth={1.5} />
              Back to sign in
            </Link>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label
                htmlFor="forgot-email"
                className="mb-1.5 block text-xs font-medium text-[var(--text-secondary)]"
              >
                Registered email address
              </label>
              <input
                id="forgot-email"
                type="email"
                required
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com"
                className="input-field"
              />
            </div>

            <button type="submit" disabled={loading} className="btn-primary w-full">
              {loading ? (
                <Loader2 className="h-4 w-4 animate-spin" strokeWidth={1.5} />
              ) : (
                <Mail className="h-4 w-4" strokeWidth={1.5} />
              )}
              Send reset link
            </button>
          </form>
        )}

        <p className="mt-5 text-center text-xs text-[var(--text-secondary)]">
          Remembered your password?{" "}
          <Link href="/login" className="font-medium text-[var(--accent-text)] hover:underline">
            Sign in
          </Link>
        </p>
      </div>
    </div>
  );
}
