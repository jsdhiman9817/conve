import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function formatRelativeDate(dateStr: string | null | undefined): string {
  if (!dateStr) return "Never";
  const date = new Date(dateStr);
  if (Number.isNaN(date.getTime())) return "Unknown";
  const diffMs = Date.now() - date.getTime();
  const diffMin = Math.floor(diffMs / 60000);
  if (diffMin < 1) return "Just now";
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDays = Math.floor(diffHr / 24);
  if (diffDays < 7) return `${diffDays}d ago`;
  return date.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

export function formatDurationMs(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function safeJsonParse<T>(raw: string, fallback: T): T {
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export const CLASSIFICATION_META: Record<
  string,
  { label: string; shortLabel: string; badgeClass: string; description: string }
> = {
  confirmed_fact: {
    label: "Confirmed fact",
    shortLabel: "Confirmed",
    badgeClass:
      "bg-[var(--positive-muted)] text-[var(--positive)] border-[var(--positive-border)]",
    description: "Verified information safe to state directly in live conversations.",
  },
  awaiting_verification: {
    label: "Awaiting verification",
    shortLabel: "Unverified",
    badgeClass:
      "bg-[var(--warning-muted)] text-[var(--warning)] border-[var(--warning-border)]",
    description: "User-provided note that still requires confirmation before stating as fact.",
  },
  assumption: {
    label: "Assumption",
    shortLabel: "Assumption",
    badgeClass:
      "bg-[var(--accent-muted)] text-[var(--accent-text)] border-[var(--border-strong)]",
    description: "Working assumption; must not be presented as a verified fact.",
  },
  missing_info: {
    label: "Missing information",
    shortLabel: "Missing",
    badgeClass:
      "bg-[var(--negative-muted)] text-[var(--negative)] border-[var(--negative-border)]",
    description: "Identified knowledge gap that needs an answer.",
  },
  hypothetical_example: {
    label: "Hypothetical example",
    shortLabel: "Hypothetical",
    badgeClass:
      "bg-surface-3 text-[var(--text-secondary)] border-border-strong",
    description: "Illustrative example only; never cite as real data.",
  },
  approved_template: {
    label: "Approved template",
    shortLabel: "Approved",
    badgeClass:
      "bg-[var(--info-muted)] text-[var(--info)] border-[var(--info-border)]",
    description: "Pre-approved phrasing ready for natural spoken delivery.",
  },
};
