import Link from "next/link";
import { WifiOff } from "lucide-react";

export default function OfflinePage() {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-surface-1 px-4 text-center">
      <div className="card max-w-md p-8">
        <div className="mx-auto mb-4 flex h-10 w-10 items-center justify-center rounded-lg border border-border-strong bg-surface-3 text-[var(--warning)]">
          <WifiOff className="h-5 w-5" strokeWidth={1.5} />
        </div>
        <h1 className="text-xl font-medium tracking-tight text-[var(--text-primary)]">
          Internet connection required
        </h1>
        <p className="mt-2 text-sm text-[var(--text-secondary)]">
          Live Copilot is installed as a web app, and real-time speech recognition,
          document indexing, and response generation require an active connection.
        </p>
        <div className="mt-6 flex justify-center gap-3">
          <Link href="/" className="btn-primary">
            Retry connection
          </Link>
        </div>
      </div>
    </div>
  );
}
