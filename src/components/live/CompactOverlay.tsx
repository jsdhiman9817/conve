"use client";

import { useEffect, useRef } from "react";
import {
  Check,
  Copy,
  Maximize2,
  Mic,
  Pause,
  Play,
  Radio,
  Square,
  Volume2,
  VolumeX,
} from "lucide-react";
import type { QuestionCategory } from "@/lib/live/filler-phrases";
import { formatDurationMs } from "@/lib/utils";

export interface OverlayTurn {
  id: string;
  speaker: string;
  text: string;
  startedMs: number;
}

export function CompactOverlay({
  turns,
  partialText,
  partialSpeaker,
  starterPhrase,
  aiResponse,
  aiPhase,
  detectedTopic,
  sessionActive,
  paused,
  elapsedMs,
  canStart,
  copied,
  speaking = false,
  isFloatingWindow = false,
  onStart,
  onTogglePause,
  onStop,
  onCopy,
  onToggleSpeak,
  onExitCompact,
}: {
  turns: OverlayTurn[];
  partialText: string;
  partialSpeaker: string;
  starterPhrase: { category: QuestionCategory; phrase: string } | null;
  aiResponse: string;
  aiPhase:
    | "idle"
    | "drafting_preview"
    | "preview_ready"
    | "refining_final"
    | "finalized";
  detectedTopic: string;
  sessionActive: boolean;
  paused: boolean;
  elapsedMs: number;
  canStart: boolean;
  copied: boolean;
  speaking?: boolean;
  isFloatingWindow?: boolean;
  onStart: () => void;
  onTogglePause: () => void;
  onStop: () => void;
  onCopy: () => void;
  onToggleSpeak?: () => void;
  onExitCompact?: () => void;
}) {
  const transcriptBottomRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    transcriptBottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [turns, partialText]);

  const recentTurns = turns.slice(-4);

  return (
    <div
      className={`flex flex-col bg-surface-1 text-[var(--text-primary)] ${
        isFloatingWindow
          ? "h-screen w-screen overflow-hidden p-3"
          : "rounded-xl border border-border-subtle p-4"
      }`}
    >
      {/* Slim Top Control Bar */}
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-border-subtle pb-3">
        <div className="flex items-center gap-2">
          <span
            className={`inline-flex items-center gap-2 rounded-md border px-2.5 py-1 font-mono text-xs tabular-nums ${
              sessionActive && !paused
                ? "border-[var(--border-strong)] bg-surface-3 text-[var(--text-primary)]"
                : sessionActive
                  ? "border-[var(--warning-border)] bg-[var(--warning-muted)] text-[var(--warning)]"
                  : "border-border-subtle bg-surface-2 text-[var(--text-secondary)]"
            }`}
          >
            <span
              className={`status-dot ${
                sessionActive && !paused
                  ? "bg-[var(--accent)]"
                  : sessionActive
                    ? "bg-[var(--warning)]"
                    : "bg-[var(--text-muted)]"
              }`}
              aria-hidden="true"
            />
            {sessionActive
              ? `${paused ? "Paused" : "Live"} · ${formatDurationMs(elapsedMs)}`
              : "Compact view"}
          </span>
          {detectedTopic && (
            <span className="hidden sm:inline-block rounded-md bg-surface-2 px-2 py-1 text-xs text-[var(--text-secondary)]">
              {detectedTopic}
            </span>
          )}
        </div>

        <div className="flex items-center gap-2">
          {!sessionActive ? (
            <button
              type="button"
              disabled={!canStart}
              onClick={onStart}
              className="btn-primary h-8 px-3 text-xs"
            >
              <Radio className="h-3.5 w-3.5" strokeWidth={1.5} />
              Start
            </button>
          ) : (
            <>
              <button
                type="button"
                onClick={onTogglePause}
                className="btn-secondary h-8 px-2.5 text-xs"
              >
                {paused ? (
                  <Play className="h-3.5 w-3.5" strokeWidth={1.5} />
                ) : (
                  <Pause className="h-3.5 w-3.5" strokeWidth={1.5} />
                )}
                {paused ? "Resume" : "Pause"}
              </button>
              <button
                type="button"
                onClick={onStop}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[var(--negative-border)] bg-[var(--negative-muted)] px-2.5 text-xs font-medium text-[var(--negative)] hover:bg-surface-3 transition-colors duration-150"
              >
                <Square className="h-3.5 w-3.5" strokeWidth={1.5} />
                Stop
              </button>
            </>
          )}

          {!isFloatingWindow && onExitCompact && (
            <button
              type="button"
              onClick={onExitCompact}
              className="btn-secondary h-8 px-2.5 text-xs"
            >
              <Maximize2 className="h-3.5 w-3.5" strokeWidth={1.5} />
              Full view
            </button>
          )}
        </div>
      </div>

      {/* Side-by-Side 2-Box Overlay */}
      <div
        className={`grid grid-cols-1 gap-3 sm:grid-cols-2 ${
          isFloatingWindow ? "min-h-0 flex-1" : "h-[66vh]"
        }`}
      >
        {/* Left Box: Incoming Questions / Live Speech */}
        <div className="flex min-h-0 flex-col rounded-xl border border-border-subtle bg-surface-2 p-4">
          <div className="mb-3 flex items-center gap-2 text-xs font-medium text-[var(--text-secondary)]">
            <Mic className="h-4 w-4 text-[var(--text-muted)]" strokeWidth={1.5} />
            <span>Spoken transcript</span>
          </div>

          <div className="flex-1 space-y-2 overflow-y-auto pr-1">
            {recentTurns.length === 0 && !partialText && (
              <p className="py-6 text-center text-xs text-[var(--text-muted)]">
                {sessionActive
                  ? "Listening for the other person's question"
                  : "Start the session to view live questions here"}
              </p>
            )}

            {recentTurns.map((t) => (
              <div
                key={t.id}
                className="rounded-lg border border-border-subtle bg-surface-3 px-3 py-2"
              >
                <div className="mb-1 flex items-center justify-between text-xs text-[var(--text-muted)]">
                  <span className="font-medium text-[var(--accent-text)]">{t.speaker}</span>
                  <span className="font-mono tabular-nums">{formatDurationMs(t.startedMs)}</span>
                </div>
                <p className="text-xs leading-relaxed text-[var(--text-primary)] sm:text-sm">
                  {t.text}
                </p>
              </div>
            ))}

            {partialText && (
              <div className="rounded-lg border border-dashed border-border-strong bg-surface-3 px-3 py-2">
                <span className="mb-0.5 block text-xs font-medium text-[var(--accent-text)]">
                  {partialSpeaker}
                </span>
                <p className="text-xs text-[var(--text-secondary)] sm:text-sm">
                  {partialText}
                </p>
              </div>
            )}
            <div ref={transcriptBottomRef} />
          </div>
        </div>

        {/* Right Box: Opening Starter + Live Suggested Answer */}
        <div className="flex min-h-0 flex-col rounded-xl border border-border-subtle bg-surface-2 p-4">
          <div className="mb-3 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="text-xs font-medium text-[var(--text-secondary)]">
                Suggested response
              </span>
              {aiPhase !== "idle" && (
                <span
                  className={`rounded-md px-2 py-0.5 text-xs ${
                    aiPhase === "finalized"
                      ? "bg-[var(--positive-muted)] text-[var(--positive)]"
                      : "bg-[var(--warning-muted)] text-[var(--warning)]"
                  }`}
                >
                  {aiPhase === "finalized"
                    ? "Ready"
                    : aiPhase === "refining_final"
                      ? "Refining"
                      : "Drafting"}
                </span>
              )}
            </div>

            {aiResponse && (
              <div className="flex items-center gap-1.5">
                {onToggleSpeak && (
                  <button
                    type="button"
                    onClick={onToggleSpeak}
                    className={`inline-flex h-7 items-center gap-1 rounded-md px-2 text-xs transition-colors duration-150 ${
                      speaking
                        ? "bg-[var(--accent)] text-white"
                        : "bg-surface-3 text-[var(--text-primary)] hover:bg-surface-0"
                    }`}
                    title={speaking ? "Stop speaking" : "Speak draft aloud"}
                  >
                    {speaking ? (
                      <VolumeX className="h-3.5 w-3.5" strokeWidth={1.5} />
                    ) : (
                      <Volume2 className="h-3.5 w-3.5" strokeWidth={1.5} />
                    )}
                    {speaking ? "Stop" : "Speak"}
                  </button>
                )}
                <button
                  type="button"
                  onClick={onCopy}
                  className="inline-flex h-7 items-center gap-1 rounded-md bg-surface-3 px-2 text-xs text-[var(--text-primary)] hover:bg-surface-0 transition-colors duration-150"
                >
                  {copied ? (
                    <Check className="h-3.5 w-3.5 text-[var(--positive)]" strokeWidth={1.5} />
                  ) : (
                    <Copy className="h-3.5 w-3.5" strokeWidth={1.5} />
                  )}
                  {copied ? "Copied" : "Copy"}
                </button>
              </div>
            )}
          </div>

          <div className="flex-1 space-y-3 overflow-y-auto pr-1">
            {starterPhrase && (
              <div className="rounded-lg border border-border-strong bg-surface-3 px-3 py-2">
                <span className="mb-0.5 block text-xs font-medium text-[var(--accent-text)]">
                  Opening line
                </span>
                <p className="text-xs font-medium text-[var(--text-primary)] sm:text-sm">
                  &ldquo;{starterPhrase.phrase}&rdquo;
                </p>
              </div>
            )}

            {aiResponse ? (
              <p className="text-sm leading-relaxed text-[var(--text-primary)] whitespace-pre-wrap sm:text-base">
                {aiResponse}
              </p>
            ) : !starterPhrase ? (
              <p className="py-6 text-center text-xs text-[var(--text-muted)]">
                Your opening starter and personalized answer will appear here
              </p>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
}
