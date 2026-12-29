import Link from "next/link";
import { WifiOff } from "lucide-react";

export default function OfflinePage() {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-surface-0 px-4 text-center">
      <div className="card max-w-md p-8">
        <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-xl bg-amber-500/15 text-amber-400">
          <WifiOff className="h-6 w-6" />
        </div>
        <h1 className="text-xl font-semibold text-[var(--text-primary)]">
          Internet Connection Required
        </h1>
        <p className="mt-2 text-sm text-[var(--text-secondary)]">
          AI Live Conversation Copilot is installed as a PWA, but real-time speech
          recognition, document indexing, and AI response generation require an active
          internet connection.
        </p>
        <div className="mt-6 flex justify-center gap-3">
          <Link href="/" className="btn-primary">
            Retry Connection
          </Link>
        </div>
      </div>
    </div>
  );
}
