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
      className={`flex flex-col bg-[#09090b] text-zinc-100 ${
        isFloatingWindow
          ? "h-screen w-screen overflow-hidden p-2.5"
          : "rounded-xl border border-white/10 p-3 sm:p-4"
      }`}
    >
      {/* Slim Top Control Bar */}
      <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2 border-b border-white/10 pb-2">
        <div className="flex items-center gap-2">
          <span
            className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-medium ${
              sessionActive && !paused
                ? "bg-rose-500/20 text-rose-300"
                : sessionActive
                  ? "bg-amber-500/20 text-amber-300"
                  : "bg-zinc-800 text-zinc-300"
            }`}
          >
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                sessionActive && !paused
                  ? "animate-pulse bg-rose-400"
                  : "bg-zinc-400"
              }`}
            />
            {sessionActive
              ? `${paused ? "PAUSED" : "LIVE"} · ${formatDurationMs(elapsedMs)}`
              : "Compact Overlay"}
          </span>
          {detectedTopic && (
            <span className="hidden sm:inline-block rounded-full bg-zinc-800/90 px-2 py-0.5 text-[10px] text-zinc-300">
              {detectedTopic}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          {!sessionActive ? (
            <button
              type="button"
              disabled={!canStart}
              onClick={onStart}
              className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-500 px-3 py-1 text-xs font-medium text-white hover:bg-indigo-400 disabled:opacity-50"
            >
              <Radio className="h-3.5 w-3.5" />
              Start
            </button>
          ) : (
            <>
              <button
                type="button"
                onClick={onTogglePause}
                className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-zinc-900 px-2.5 py-1 text-xs font-medium text-zinc-200 hover:bg-zinc-800"
              >
                {paused ? (
                  <Play className="h-3 w-3" />
                ) : (
                  <Pause className="h-3 w-3" />
                )}
                {paused ? "Resume" : "Pause"}
              </button>
              <button
                type="button"
                onClick={onStop}
                className="inline-flex items-center gap-1 rounded-lg bg-rose-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-rose-500"
              >
                <Square className="h-3 w-3" />
                Stop
              </button>
            </>
          )}

          {!isFloatingWindow && onExitCompact && (
            <button
              type="button"
              onClick={onExitCompact}
              className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-zinc-900 px-2.5 py-1 text-xs text-zinc-300 hover:bg-zinc-800"
            >
              <Maximize2 className="h-3 w-3" />
              Full View
            </button>
          )}
        </div>
      </div>

      {/* Side-by-Side 2-Box Overlay */}
      <div
        className={`grid grid-cols-1 gap-2.5 sm:grid-cols-2 ${
          isFloatingWindow ? "min-h-0 flex-1" : "h-[66vh]"
        }`}
      >
        {/* Left Box: Incoming Questions / Live Speech */}
        <div className="flex min-h-0 flex-col rounded-xl border border-white/10 bg-[#111114] p-3">
          <div className="mb-2 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
            <Mic className="h-3.5 w-3.5 text-indigo-400" />
            <span>Questions / Spoken</span>
          </div>

          <div className="flex-1 space-y-2 overflow-y-auto pr-1">
            {recentTurns.length === 0 && !partialText && (
              <p className="py-6 text-center text-xs text-zinc-500">
                {sessionActive
                  ? "Listening for the other person's question..."
                  : "Click Start to listen and view questions here."}
              </p>
            )}

            {recentTurns.map((t) => (
              <div
                key={t.id}
                className="rounded-lg border border-white/5 bg-zinc-900/80 px-2.5 py-2"
              >
                <div className="mb-0.5 flex items-center justify-between text-[10px] text-zinc-500">
                  <span className="font-medium text-indigo-400">{t.speaker}</span>
                  <span>{formatDurationMs(t.startedMs)}</span>
                </div>
                <p className="text-xs leading-relaxed text-zinc-100 sm:text-sm">
                  {t.text}
                </p>
              </div>
            ))}

            {partialText && (
              <div className="rounded-lg border border-dashed border-indigo-400/40 bg-indigo-500/10 px-2.5 py-2">
                <span className="block text-[10px] font-medium text-indigo-300">
                  {partialSpeaker} (Speaking...)
                </span>
                <p className="text-xs italic text-zinc-200 sm:text-sm">
                  {partialText}
                </p>
              </div>
            )}
            <div ref={transcriptBottomRef} />
          </div>
        </div>

        {/* Right Box: Opening Starter + Live Suggested Answer */}
        <div className="flex min-h-0 flex-col rounded-xl border border-white/10 bg-[#111114] p-3">
          <div className="mb-2 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                Your Answer
              </span>
              {aiPhase !== "idle" && (
                <span
                  className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${
                    aiPhase === "finalized"
                      ? "bg-emerald-500/15 text-emerald-400"
                      : "bg-amber-500/15 text-amber-300"
                  }`}
                >
                  {aiPhase === "finalized"
                    ? "Ready"
                    : aiPhase === "refining_final"
                      ? "Refining..."
                      : "Drafting..."}
                </span>
              )}
            </div>

            {aiResponse && (
              <div className="flex items-center gap-1.5">
                {onToggleSpeak && (
                  <button
                    type="button"
                    onClick={onToggleSpeak}
                    className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] ${
                      speaking
                        ? "bg-indigo-500 text-white"
                        : "bg-zinc-800 text-zinc-200 hover:bg-zinc-700"
                    }`}
                    title={speaking ? "Stop speaking" : "Speak draft aloud"}
                  >
                    {speaking ? (
                      <VolumeX className="h-3 w-3" />
                    ) : (
                      <Volume2 className="h-3 w-3" />
                    )}
                    {speaking ? "Stop" : "Speak"}
                  </button>
                )}
                <button
                  type="button"
                  onClick={onCopy}
                  className="inline-flex items-center gap-1 rounded-md bg-zinc-800 px-2 py-1 text-[11px] text-zinc-200 hover:bg-zinc-700"
                >
                  {copied ? (
                    <Check className="h-3 w-3 text-emerald-400" />
                  ) : (
                    <Copy className="h-3 w-3" />
                  )}
                  {copied ? "Copied" : "Copy"}
                </button>
              </div>
            )}
          </div>

          <div className="flex-1 space-y-2.5 overflow-y-auto pr-1">
            {starterPhrase && (
              <div className="rounded-lg border border-indigo-400/30 bg-indigo-500/10 px-2.5 py-2">
                <span className="block text-[10px] font-semibold uppercase tracking-wider text-indigo-300">
                  Start with
                </span>
                <p className="text-xs font-medium text-zinc-100 sm:text-sm">
                  &ldquo;{starterPhrase.phrase}&rdquo;
                </p>
              </div>
            )}

            {aiResponse ? (
              <p className="text-sm leading-relaxed text-zinc-50 whitespace-pre-wrap sm:text-base">
                {aiResponse}
              </p>
            ) : !starterPhrase ? (
              <p className="py-6 text-center text-xs text-zinc-500">
                Your opening starter and personalized answer will appear here.
              </p>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
}
