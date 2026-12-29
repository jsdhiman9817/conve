"use client";

import { useEffect, useState } from "react";
import { Download, WifiOff, X } from "lucide-react";

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

export function PwaRegistrar() {
  const [isOnline, setIsOnline] = useState(true);
  const [installPrompt, setInstallPrompt] = useState<BeforeInstallPromptEvent | null>(
    null
  );
  const [dismissedInstall, setDismissedInstall] = useState(false);

  useEffect(() => {
    setIsOnline(navigator.onLine);
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);

    const onBeforeInstall = (e: Event) => {
      e.preventDefault();
      setInstallPrompt(e as BeforeInstallPromptEvent);
    };
    window.addEventListener("beforeinstallprompt", onBeforeInstall);

    if ("serviceWorker" in navigator) {
      if (process.env.NODE_ENV === "production") {
        navigator.serviceWorker.register("/sw.js").catch(() => {});
      } else {
        // Ensure dev mode never serves stale cached JS chunks from a previous build
        navigator.serviceWorker
          .getRegistrations()
          .then((regs) => Promise.all(regs.map((r) => r.unregister())))
          .catch(() => {});
        if ("caches" in window) {
          caches
            .keys()
            .then((keys) =>
              Promise.all(
                keys
                  .filter((k) => k.startsWith("live-copilot-"))
                  .map((k) => caches.delete(k))
              )
            )
            .catch(() => {});
        }
      }
    }

    return () => {
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
      window.removeEventListener("beforeinstallprompt", onBeforeInstall);
    };
  }, []);

  const handleInstall = async () => {
    if (!installPrompt) return;
    await installPrompt.prompt();
    await installPrompt.userChoice;
    setInstallPrompt(null);
  };

  return (
    <>
      {!isOnline && (
        <div className="fixed top-0 inset-x-0 z-50 flex items-center justify-center gap-2 border-b border-[var(--warning)]/30 bg-[var(--warning-muted)] px-4 py-2 text-xs font-medium text-[var(--warning)] backdrop-blur-sm">
          <WifiOff className="h-3.5 w-3.5 shrink-0" strokeWidth={1.5} />
          <span>
            You are offline. Cached views remain accessible, but live transcription and AI
            responses require an active internet connection.
          </span>
        </div>
      )}

      {installPrompt && !dismissedInstall && (
        <div className="fixed bottom-20 right-4 z-40 hidden sm:flex items-center gap-3 rounded-xl border border-border-strong bg-surface-2 px-4 py-2.5 shadow-lg lg:bottom-5">
          <Download className="h-4 w-4 text-[var(--accent-text)]" strokeWidth={1.5} />
          <div className="text-xs">
            <p className="font-medium text-[var(--text-primary)]">
              Install Live Copilot
            </p>
            <p className="text-[var(--text-muted)]">
              Add to desktop or home screen
            </p>
          </div>
          <button
            type="button"
            onClick={handleInstall}
            className="btn-primary py-1 px-2.5 text-xs"
          >
            Install
          </button>
          <button
            type="button"
            onClick={() => setDismissedInstall(true)}
            aria-label="Dismiss install prompt"
            className="text-[var(--text-muted)] hover:text-[var(--text-primary)]"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}
    </>
  );
}
