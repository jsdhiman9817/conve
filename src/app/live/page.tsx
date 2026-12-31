"use client";

import { memo, useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Copy,
  Eraser,
  Gauge,
  Loader2,
  Mic,
  MicOff,
  Minimize2,
  Pause,
  PictureInPicture2,
  Play,
  Radio,
  RefreshCw,
  ShieldCheck,
  Square,
  Volume2,
  VolumeX,
  Wifi,
  WifiOff,
  Zap,
} from "lucide-react";
import { CompactOverlay } from "@/components/live/CompactOverlay";
import { ErrorBanner, LoadingState, PageHeader } from "@/components/ui/StateViews";
import { AI_PROVIDER_CATALOG, STT_PROVIDER_CATALOG } from "@/lib/ai/catalog";
import {
  fetchBootstrapData,
  getCachedBootstrapSnapshot,
} from "@/lib/cache/client-store";
import {
  LiveAudioCapture,
  listMicrophoneDevices,
  type AudioDeviceInfo,
  type AudioSourceType,
} from "@/lib/audio/capture";
import { createInitialSessionMemory } from "@/lib/live/memory";
import {
  detectQuestionCategory,
  selectProfessionalStarter,
  type QuestionCategory,
} from "@/lib/live/filler-phrases";
import {
  computeFinalizeHoldMs,
  detectSlowNetworkConnection,
  evaluateSemanticCheckpoint,
  hasMaterialTopicShift,
  mergeStitchedUtterance,
  shouldForwardAudioChunk,
  shouldStitchWithPreviousUtterance,
} from "@/lib/live/turn-detector";
import {
  BrowserSpeechRecognitionClient,
  WebSocketSpeechClient,
  WhisperChunkedSpeechClient,
  type SpeechRecognitionClient,
} from "@/lib/speech/client-adapters";
import { consumeSSEStream } from "@/lib/streaming/sse-client";
import { createClient } from "@/lib/supabase/client";
import { isSupabaseConfigured } from "@/lib/supabase/config";
import { CLASSIFICATION_META, formatDurationMs } from "@/lib/utils";
import type {
  AIProfile,
  AIProviderId,
  APIConfigurationPublic,
  LatencyMetrics,
  RetrievedKnowledge,
  SessionMemoryState,
  STTProviderId,
  UserSettings,
} from "@/types/domain";

interface LiveTurn {
  id: string;
  speaker: string;
  text: string;
  startedMs: number;
  suggestion?: string;
}

const TranscriptTurnsList = memo(function TranscriptTurnsList({
  turns,
  onDraftReply,
}: {
  turns: LiveTurn[];
  onDraftReply: (turn: LiveTurn) => void;
}) {
  return (
    <>
      {turns.map((turn) => (
        <div
          key={turn.id}
          className="group rounded-lg border border-border-subtle bg-surface-3 p-3 transition-colors duration-150 hover:border-border-strong"
        >
          <div className="mb-1 flex items-center justify-between text-xs">
            <span className="font-medium text-[var(--accent-text)]">{turn.speaker}</span>
            <div className="flex items-center gap-2">
              <span className="font-mono tabular-nums text-[var(--text-muted)]">
                {formatDurationMs(turn.startedMs)}
              </span>
              <button
                type="button"
                onClick={() => onDraftReply(turn)}
                className="text-xs text-[var(--text-secondary)] opacity-0 group-hover:opacity-100 focus:opacity-100 hover:text-[var(--text-primary)] hover:underline transition-opacity duration-150"
              >
                Draft reply
              </button>
            </div>
          </div>
          <p className="text-sm leading-relaxed text-[var(--text-primary)]">
            {turn.text}
          </p>
        </div>
      ))}
    </>
  );
});

export default function LiveRoomPage() {
  // Configuration & metadata
  const [profiles, setProfiles] = useState<AIProfile[]>([]);
  const [apiConfigs, setApiConfigs] = useState<APIConfigurationPublic[]>([]);
  const [settings, setSettings] = useState<UserSettings | null>(null);
  const [loadingInit, setLoadingInit] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Session setup selections
  const [selectedProfileId, setSelectedProfileId] = useState("");
  const [sttProvider, setSttProvider] = useState<STTProviderId>("browser_speech");
  const [aiProvider, setAiProvider] = useState<AIProviderId>("openai");
  const [aiModel, setAiModel] = useState("gpt-4o-mini");
  const [inputLanguage, setInputLanguage] = useState("en-US");
  const [responseLanguage, setResponseLanguage] = useState("English");
  const [responseStyle, setResponseStyle] = useState("natural_spoken");
  const [audioSource, setAudioSource] = useState<AudioSourceType>("microphone");
  const [devices, setDevices] = useState<AudioDeviceInfo[]>([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState("");

  // Live session runtime state
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [sessionActive, setSessionActive] = useState(false);
  const [paused, setPaused] = useState(false);
  const [micPermission, setMicPermission] = useState<
    "unknown" | "granted" | "denied"
  >("unknown");
  const [wsStatus, setWsStatus] = useState<
    "connecting" | "connected" | "reconnecting" | "disconnected"
  >("disconnected");
  const [isOnline, setIsOnline] = useState(true);
  const [elapsedMs, setElapsedMs] = useState(0);

  // Transcript & AI response state
  const [turns, setTurns] = useState<LiveTurn[]>([]);
  const [partialText, setPartialText] = useState("");
  const [partialSpeaker, setPartialSpeaker] = useState("Speaker");
  const [aiResponse, setAiResponse] = useState("");
  const [aiPhase, setAiPhase] = useState<
    | "idle"
    | "drafting_preview"
    | "preview_ready"
    | "refining_final"
    | "finalized"
  >("idle");
  const [detectedTopic, setDetectedTopic] = useState<string>("");
  const [starterPhrase, setStarterPhrase] = useState<{
    category: QuestionCategory;
    phrase: string;
  } | null>(null);
  const [factsUsed, setFactsUsed] = useState<
    Array<Pick<RetrievedKnowledge, "source_id" | "title" | "classification" | "source_kind">>
  >([]);
  const [latency, setLatency] = useState<LatencyMetrics>({});
  const [failoverNotice, setFailoverNotice] = useState<string | null>(null);
  const [memoryState, setMemoryState] = useState<SessionMemoryState>(
    createInitialSessionMemory()
  );
  const [copied, setCopied] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [lowBandwidthMode, setLowBandwidthMode] = useState(false);
  const [turboHoldMode, setTurboHoldMode] = useState(true);
  const [compactMode, setCompactMode] = useState(false);
  const [pipContainer, setPipContainer] = useState<HTMLElement | null>(null);
  const [pipSupported, setPipSupported] = useState(false);
  const pipWindowRef = useRef<Window | null>(null);
  const [mobileTab, setMobileTab] = useState<
    "split" | "transcript" | "response" | "memory"
  >("split");

  // Mutable refs for real-time audio/AI orchestration
  const audioCaptureRef = useRef<LiveAudioCapture | null>(null);
  const speechClientRef = useRef<SpeechRecognitionClient | null>(null);
  const aiAbortRef = useRef<AbortController | null>(null);
  const draftDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastDraftInputRef = useRef("");
  const activeDraftInputRef = useRef("");
  const lastSttLatencyRef = useRef<number | undefined>(undefined);
  const lastTranscriptDeliveryRef = useRef<number | undefined>(undefined);
  const stageADraftedRef = useRef(false);
  const stageAInputRef = useRef("");
  const preliminaryDraftRef = useRef("");
  const starterTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const finalizeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastFinalTurnMetaRef = useRef<{
    turnId: string;
    speaker: string;
    text: string;
    startedMs: number;
    finalizedAtMs: number;
  } | null>(null);
  const starterChosenForTurnRef = useRef(false);
  const starterCategoryRef = useRef<QuestionCategory | null>(null);
  const recentStartersRef = useRef<string[]>([]);
  const speechOnsetAtRef = useRef<number | null>(null);
  const meaningfulPhraseAtRef = useRef<number | null>(null);
  const completedQuestionAtRef = useRef<number | null>(null);
  const audioBarRef = useRef<HTMLDivElement | null>(null);
  const profilesRef = useRef<AIProfile[]>([]);
  const turnsRef = useRef<LiveTurn[]>([]);
  const memoryRef = useRef<SessionMemoryState>(memoryState);
  const sessionIdRef = useRef<string | null>(null);
  const pausedRef = useRef(false);
  const sessionActiveRef = useRef(false);
  const lowBandwidthRef = useRef(false);
  const turboHoldRef = useRef(true);
  const lastSpeechEnergyAtRef = useRef(0);
  const wakeLockRef = useRef<{ release: () => Promise<void> } | null>(null);
  const transcriptScrollRef = useRef<HTMLDivElement | null>(null);

  const updateAudioMeterDom = useCallback((lvl: number) => {
    if (audioBarRef.current) {
      audioBarRef.current.style.width = `${Math.min(100, Math.round(lvl * 100))}%`;
    }
    if (lvl > 0.025) {
      lastSpeechEnergyAtRef.current = Date.now();
    }
    if (
      sessionActiveRef.current &&
      !pausedRef.current &&
      lvl > 0.08 &&
      speechOnsetAtRef.current === null
    ) {
      speechOnsetAtRef.current = performance.now();
    }
  }, []);

  turnsRef.current = turns;
  profilesRef.current = profiles;
  memoryRef.current = memoryState;
  sessionIdRef.current = sessionId;
  pausedRef.current = paused;
  sessionActiveRef.current = sessionActive;
  lowBandwidthRef.current = lowBandwidthMode;
  turboHoldRef.current = turboHoldMode;

  // Load initial profiles, settings, API status, and devices
  useEffect(() => {
    setIsOnline(navigator.onLine);
    setPipSupported(
      typeof window !== "undefined" && "documentPictureInPicture" in window
    );
    const navConn = (
      navigator as unknown as {
        connection?: { saveData?: boolean; effectiveType?: string };
      }
    ).connection;
    if (detectSlowNetworkConnection(navConn)) {
      setLowBandwidthMode(true);
    }
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);

    const applyBootstrap = (boot: {
      profiles: AIProfile[];
      configurations: APIConfigurationPublic[];
      settings: UserSettings;
    }) => {
      const profList = boot.profiles ?? [];
      setProfiles(profList);
      const configs = boot.configurations ?? [];
      setApiConfigs(configs);
      if (boot.settings) {
        setSettings(boot.settings);
        if (boot.settings.default_stt_provider) {
          setSttProvider(boot.settings.default_stt_provider);
        }
        if (boot.settings.default_input_language) {
          setInputLanguage(boot.settings.default_input_language);
        }
      }

      const urlProfile =
        typeof window !== "undefined"
          ? new URLSearchParams(window.location.search).get("profileId")
          : null;
      const chosenProfile =
        (urlProfile && profList.find((p) => p.id === urlProfile)?.id) ||
        profList[0]?.id ||
        "";
      setSelectedProfileId((prev) => prev || chosenProfile);

      const connectedAi =
        configs.find((c) => c.category === "ai" && c.last_test_status === "connected") ||
        configs.find((c) => c.category === "ai" && c.is_active);
      if (connectedAi) {
        const prov = connectedAi.provider as AIProviderId;
        setAiProvider(prov);
        const catalog = AI_PROVIDER_CATALOG.find((p) => p.id === prov);
        setAiModel(
          connectedAi.default_model || catalog?.defaultModel || "gpt-4o-mini"
        );
      }
    };

    const cached = getCachedBootstrapSnapshot();
    if (cached) {
      applyBootstrap(cached);
      setLoadingInit(false);
    }

    const init = async () => {
      try {
        const fresh = await fetchBootstrapData();
        applyBootstrap(fresh);
        setLoadingInit(false);
        void listMicrophoneDevices()
          .then((micList) => {
            setDevices(micList);
            if (micList[0]) setSelectedDeviceId(micList[0].deviceId);
          })
          .catch(() => {});
      } catch (err) {
        if (!cached) {
          setError(err instanceof Error ? err.message : "Failed to initialize Live Room.");
        }
        setLoadingInit(false);
      }
    };

    void init();
    return () => {
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
    };
  }, []);

  // Session elapsed timer
  useEffect(() => {
    if (!sessionActive) return;
    const started = Date.now() - elapsedMs;
    const id = setInterval(() => {
      setElapsedMs(Date.now() - started);
    }, 1000);
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionActive]);

  // Auto-scroll only inside the transcript container so outer page / controls never jump
  useEffect(() => {
    if (settings?.auto_scroll_transcript !== false) {
      const container = transcriptScrollRef.current;
      if (container) {
        container.scrollTop = container.scrollHeight;
      }
    }
  }, [turns, partialText, settings?.auto_scroll_transcript]);

  // Trigger two-stage AI response stream (Stage A Instant Preview -> Stage B Finalize)
  const triggerAIResponse = useCallback(
    async (
      utterance: string,
      opts: {
        isPartial: boolean;
        stage: "instant_draft" | "finalize";
        speaker: string;
        startedMs: number;
        detectedTopic?: string;
        rewriteMode?: "default" | "shorten" | "professional" | "simple" | "regenerate";
      }
    ) => {
      if (!selectedProfileId || !utterance.trim()) return;

      // Cancel previous in-flight generation cleanly
      aiAbortRef.current?.abort();
      const controller = new AbortController();
      aiAbortRef.current = controller;

      activeDraftInputRef.current = utterance.trim();
      lastDraftInputRef.current = utterance.trim();
      const isInstantStage = opts.stage === "instant_draft";
      if (isInstantStage) {
        stageAInputRef.current = utterance.trim();
      }
      const canSafelyAppendToStageA =
        !isInstantStage &&
        (opts.rewriteMode ?? "default") === "default" &&
        preliminaryDraftRef.current.trim().split(/\s+/).length >= 6 &&
        !hasMaterialTopicShift(stageAInputRef.current, utterance) &&
        detectQuestionCategory(stageAInputRef.current) ===
          detectQuestionCategory(utterance);
      const lockedOpening = canSafelyAppendToStageA
        ? preliminaryDraftRef.current.trim()
        : "";
      setAiPhase(isInstantStage ? "drafting_preview" : "refining_final");

      let replacedOnFirstToken = false;
      let streamedContinuation = "";
      const triggerTime = Date.now();

      // Smart timing: show a non-repetitive opening starter only if AI hasn't started streaming within 90ms
      const activeProfile = profilesRef.current.find(
        (p) => p.id === selectedProfileId
      );
      if (!starterChosenForTurnRef.current) {
        if (starterTimerRef.current) clearTimeout(starterTimerRef.current);
        starterTimerRef.current = setTimeout(() => {
          if (replacedOnFirstToken || controller.signal.aborted) return;
          const picked = selectProfessionalStarter({
            text: utterance,
            recentPhrases: recentStartersRef.current,
            formality: activeProfile?.formality_level,
            complexity: activeProfile?.english_complexity,
          });
          if (picked) {
            starterChosenForTurnRef.current = true;
            starterCategoryRef.current = picked.category;
            recentStartersRef.current = [
              ...recentStartersRef.current.slice(-5),
              picked.phrase,
            ];
            setStarterPhrase(picked);
          }
        }, 90);
      }

      try {
        await consumeSSEStream(
          "/api/live/respond",
          {
            sessionId: sessionIdRef.current,
            profileId: selectedProfileId,
            utterance: utterance.trim(),
            speakerLabel: opts.speaker,
            startedMs: opts.startedMs,
            isPartial: opts.isPartial,
            stage: opts.stage,
            preliminaryDraft: lockedOpening || undefined,
            appendToDraft: Boolean(lockedOpening),
            detectedTopic: opts.detectedTopic || undefined,
            saveTranscript: settings?.save_transcripts ?? true,
            recentTurns: turnsRef.current.slice(-3).map((t) => ({
              speaker: t.speaker,
              text: t.text,
              suggestion: t.suggestion,
            })),
            memoryState: memoryRef.current,
            rewriteMode: opts.rewriteMode ?? "default",
            responseStyle,
            responseLanguage,
            provider: aiProvider,
            model: aiModel,
          },
          {
            onEvent: (event, data) => {
              if (controller.signal.aborted) return;
              if (event === "meta") {
                const payload = data as {
                  factsUsed?: Array<
                    Pick<
                      RetrievedKnowledge,
                      "source_id" | "title" | "classification" | "source_kind"
                    >
                  >;
                  contextRetrievalMs?: number;
                };
                setFactsUsed(payload.factsUsed ?? []);
                if (payload.contextRetrievalMs !== undefined) {
                  setLatency((prev) => ({
                    ...prev,
                    contextRetrievalMs: payload.contextRetrievalMs,
                  }));
                }
              } else if (event === "failover") {
                const payload = data as {
                  fromProvider?: string;
                  toProvider?: string;
                  reason?: string;
                };
                if (payload.fromProvider && payload.toProvider) {
                  setFailoverNotice(
                    `Auto-switched ${payload.fromProvider} → ${payload.toProvider}${
                      payload.reason ? ` (${payload.reason})` : ""
                    }`
                  );
                }
              } else if (event === "retry") {
                const payload = data as { attempt?: number };
                setLatency((prev) => ({
                  ...prev,
                  retryCount: (prev.retryCount ?? 0) + (payload.attempt ? 1 : 0),
                }));
              } else if (event === "telemetry") {
                const payload = data as {
                  aiTtftMs?: number;
                  contextRetrievalMs?: number;
                  cachedFastHit?: boolean;
                };
                const phraseToFirstDraftMs =
                  isInstantStage && meaningfulPhraseAtRef.current !== null
                    ? Math.round(performance.now() - meaningfulPhraseAtRef.current)
                    : undefined;
                setLatency((prev) => ({
                  ...prev,
                  sttDelayMs: lastSttLatencyRef.current,
                  transcriptDeliveryMs: lastTranscriptDeliveryRef.current,
                  contextRetrievalMs:
                    payload.contextRetrievalMs ?? prev.contextRetrievalMs,
                  aiTtftMs: payload.aiTtftMs,
                  cachedFastHit: Boolean(payload.cachedFastHit),
                  ...(phraseToFirstDraftMs !== undefined
                    ? { phraseToFirstDraftMs }
                    : {}),
                }));
              } else if (event === "delta") {
                const payload = data as { text?: string };
                if (payload.text) {
                  if (!replacedOnFirstToken) {
                    replacedOnFirstToken = true;
                    // If AI responded before the 90ms filler threshold, skip showing filler
                    if (starterTimerRef.current) {
                      clearTimeout(starterTimerRef.current);
                      starterTimerRef.current = null;
                    }
                  }
                  if (lockedOpening) {
                    streamedContinuation += payload.text;
                    const sep =
                      streamedContinuation.startsWith(" ") ||
                      streamedContinuation.startsWith(",") ||
                      streamedContinuation.startsWith(".")
                        ? ""
                        : " ";
                    setAiResponse(`${lockedOpening}${sep}${streamedContinuation}`);
                  } else {
                    streamedContinuation += payload.text;
                    setAiResponse(streamedContinuation);
                  }
                  if (!isInstantStage || streamedContinuation.length >= 40) {
                    setStarterPhrase(null);
                  }
                }
              } else if (event === "done") {
                const payload = data as {
                  fullText?: string;
                  aiTtftMs?: number;
                  endToEndMs?: number;
                  contextRetrievalMs?: number;
                  cachedFastHit?: boolean;
                };
                const finalSuggestion = payload.fullText ?? "";
                if (finalSuggestion) {
                  setAiResponse(finalSuggestion);
                  if (isInstantStage) {
                    preliminaryDraftRef.current = finalSuggestion;
                  } else {
                    preliminaryDraftRef.current = "";
                  }
                }
                if (!isInstantStage) {
                  setStarterPhrase(null);
                }
                setAiPhase(isInstantStage ? "preview_ready" : "finalized");

                const questionToFinalizedMs =
                  !isInstantStage && completedQuestionAtRef.current !== null
                    ? Math.round(performance.now() - completedQuestionAtRef.current)
                    : undefined;

                setLatency((prev) => ({
                  ...prev,
                  sttDelayMs: lastSttLatencyRef.current,
                  transcriptDeliveryMs: lastTranscriptDeliveryRef.current,
                  contextRetrievalMs:
                    payload.contextRetrievalMs ?? prev.contextRetrievalMs,
                  aiTtftMs: payload.aiTtftMs ?? prev.aiTtftMs,
                  cachedFastHit: payload.cachedFastHit ?? prev.cachedFastHit,
                  ...(questionToFinalizedMs !== undefined
                    ? { questionToFinalizedMs }
                    : {}),
                  endToEndMs:
                    (lastSttLatencyRef.current ?? 0) +
                    (payload.endToEndMs ?? Date.now() - triggerTime),
                }));

                if (!opts.isPartial && !isInstantStage) {
                  setTurns((prev) => {
                    const updated = [...prev];
                    const lastIdx = updated.length - 1;
                    if (lastIdx >= 0) {
                      updated[lastIdx] = {
                        ...updated[lastIdx],
                        suggestion: finalSuggestion,
                      };
                    }
                    return updated;
                  });
                  setMemoryState((prev) => ({
                    ...prev,
                    currentTopic: opts.detectedTopic || prev.currentTopic,
                    turnCount: prev.turnCount + 1,
                    answeredQuestions: utterance.includes("?")
                      ? [...prev.answeredQuestions.slice(-7), utterance.trim()]
                      : prev.answeredQuestions,
                    rollingSummary: [
                      prev.rollingSummary,
                      `${opts.speaker}: ${utterance.trim().slice(0, 100)}`,
                    ]
                      .filter(Boolean)
                      .join(" | ")
                      .slice(-700),
                  }));
                }
              } else if (event === "error") {
                const payload = data as { error?: string };
                setLatency((prev) => ({
                  ...prev,
                  apiFailures: (prev.apiFailures ?? 0) + 1,
                }));
                setError(payload.error || "Live AI generation failed.");
                setAiPhase("idle");
              }
            },
            onError: (err) => {
              if (!controller.signal.aborted) {
                setLatency((prev) => ({
                  ...prev,
                  apiFailures: (prev.apiFailures ?? 0) + 1,
                }));
                setError(err.message);
                setAiPhase("idle");
              }
            },
          },
          controller.signal
        );
      } catch (err) {
        if (!controller.signal.aborted) {
          setLatency((prev) => ({
            ...prev,
            apiFailures: (prev.apiFailures ?? 0) + 1,
          }));
          setError(err instanceof Error ? err.message : "Live AI stream error.");
          setAiPhase("idle");
        }
      }
    },
    [
      selectedProfileId,
      settings?.save_transcripts,
      responseStyle,
      responseLanguage,
      aiProvider,
      aiModel,
    ]
  );

  // Handle incoming STT events (partial & final)
  const handleTranscriptEvent = useCallback(
    (event: {
      type: "partial" | "final" | "status" | "error";
      text: string;
      speaker?: string;
      startedMs?: number;
      confidence?: number;
      sttLatencyMs?: number;
      speechFinal?: boolean;
      error?: string;
    }) => {
      if (pausedRef.current) return;

      if (event.type === "error") {
        setError(event.error || "Speech recognition error.");
        return;
      }
      if (event.type === "status") return;

      const deliveredStart = performance.now();

      if (event.sttLatencyMs !== undefined) {
        lastSttLatencyRef.current = event.sttLatencyMs;
      }

      const speaker = event.speaker || "Speaker";
      const startedMs = event.startedMs ?? elapsedMs;

      if (speechOnsetAtRef.current !== null) {
        const speechToTranscriptMs = Math.max(
          1,
          Math.round(performance.now() - speechOnsetAtRef.current)
        );
        speechOnsetAtRef.current = null;
        setLatency((prev) => ({ ...prev, speechToTranscriptMs }));
      }

      if (event.type === "partial") {
        // If speaker resumed shortly after a 1s pause, pause any pending Stage B lock
        // and stitch the continuation preview smoothly onto their previous phrase.
        const prevMeta = lastFinalTurnMetaRef.current;
        const isContinuingPreviousTurn =
          Boolean(prevMeta) &&
          shouldStitchWithPreviousUtterance({
            previousText: prevMeta!.text,
            nextText: event.text,
            gapMs: Date.now() - prevMeta!.finalizedAtMs,
            sameSpeaker: prevMeta!.speaker === speaker,
          });

        if (isContinuingPreviousTurn && finalizeTimerRef.current) {
          clearTimeout(finalizeTimerRef.current);
          finalizeTimerRef.current = null;
        }

        const effectivePartialText = isContinuingPreviousTurn
          ? mergeStitchedUtterance(prevMeta!.text, event.text)
          : event.text;

        setPartialText(event.text);
        setPartialSpeaker(speaker);
        lastTranscriptDeliveryRef.current = Math.max(
          1,
          Math.round(performance.now() - deliveredStart)
        );

        const decision = evaluateSemanticCheckpoint({
          text: effectivePartialText,
          isFinal: false,
          confidence: event.confidence,
          stageADraftedForUtterance: stageADraftedRef.current,
          lastDraftInput: lastDraftInputRef.current,
        });

        setDetectedTopic(decision.detectedTopic);

        // Instant opening starter (< 50 ms) as soon as a clear question category is detected
        if (
          !starterChosenForTurnRef.current ||
          starterCategoryRef.current === "neutral"
        ) {
          const activeProfile = profilesRef.current.find(
            (p) => p.id === selectedProfileId
          );
          const instantStarter = selectProfessionalStarter({
            text: effectivePartialText,
            recentPhrases: recentStartersRef.current,
            formality: activeProfile?.formality_level,
            complexity: activeProfile?.english_complexity,
          });
          if (
            instantStarter &&
            (!starterChosenForTurnRef.current || instantStarter.category !== "neutral")
          ) {
            starterChosenForTurnRef.current = true;
            starterCategoryRef.current = instantStarter.category;
            recentStartersRef.current = [
              ...recentStartersRef.current.slice(-5),
              instantStarter.phrase,
            ];
            setStarterPhrase(instantStarter);
          }
        }

        if (decision.shouldTrigger) {
          if (decision.stage === "stage_a_instant_draft") {
            if (lowBandwidthRef.current) {
              // On slow connections, keep local 50ms opening starter visible and save network for Stage B
              return;
            }
            stageADraftedRef.current = true;
            meaningfulPhraseAtRef.current = performance.now();
            if (draftDebounceRef.current) clearTimeout(draftDebounceRef.current);
            draftDebounceRef.current = setTimeout(() => {
              void triggerAIResponse(effectivePartialText, {
                isPartial: true,
                stage: "instant_draft",
                speaker,
                startedMs,
                detectedTopic: decision.detectedTopic,
              });
            }, 40);
          } else if (
            decision.stage === "stage_b_refine" &&
            hasMaterialTopicShift(activeDraftInputRef.current, effectivePartialText)
          ) {
            if (draftDebounceRef.current) clearTimeout(draftDebounceRef.current);
            draftDebounceRef.current = setTimeout(() => {
              void triggerAIResponse(effectivePartialText, {
                isPartial: true,
                stage: "finalize",
                speaker,
                startedMs,
                detectedTopic: decision.detectedTopic,
              });
            }, 60);
          }
        }
        return;
      }

      if (event.type === "final") {
        const cleanText = event.text.trim();
        if (!cleanText) return;

        setPartialText("");
        lastTranscriptDeliveryRef.current = Math.max(
          1,
          Math.round(performance.now() - deliveredStart)
        );
        if (draftDebounceRef.current) {
          clearTimeout(draftDebounceRef.current);
          draftDebounceRef.current = null;
        }
        if (finalizeTimerRef.current) {
          clearTimeout(finalizeTimerRef.current);
          finalizeTimerRef.current = null;
        }

        const nowMs = Date.now();
        const prevMeta = lastFinalTurnMetaRef.current;
        const shouldStitch =
          Boolean(prevMeta) &&
          shouldStitchWithPreviousUtterance({
            previousText: prevMeta!.text,
            nextText: cleanText,
            gapMs: nowMs - prevMeta!.finalizedAtMs,
            sameSpeaker: prevMeta!.speaker === speaker,
          });

        let turnId: string;
        let combinedText: string;
        let turnStartedMs: number;

        if (shouldStitch && prevMeta) {
          turnId = prevMeta.turnId;
          combinedText = mergeStitchedUtterance(prevMeta.text, cleanText);
          turnStartedMs = prevMeta.startedMs;
          setTurns((prev) =>
            prev.map((t) =>
              t.id === turnId ? { ...t, text: combinedText } : t
            )
          );
        } else {
          turnId = `turn-${nowMs}-${Math.random().toString(36).slice(2, 6)}`;
          combinedText = cleanText;
          turnStartedMs = startedMs;
          setTurns((prev) => [
            ...prev,
            {
              id: turnId,
              speaker,
              text: combinedText,
              startedMs: turnStartedMs,
            },
          ]);
        }

        lastFinalTurnMetaRef.current = {
          turnId,
          speaker,
          text: combinedText,
          startedMs: turnStartedMs,
          finalizedAtMs: nowMs,
        };

        const decision = evaluateSemanticCheckpoint({
          text: combinedText,
          isFinal: true,
          confidence: event.confidence,
          stageADraftedForUtterance: stageADraftedRef.current,
          lastDraftInput: lastDraftInputRef.current,
        });

        setDetectedTopic(decision.detectedTopic);

        // If no instant preview has started yet for this turn, start Stage A immediately
        // while holding Stage B finalization briefly for potential 1s continuation pauses.
        // Instant opening starter (< 50 ms) as soon as a clear question category is detected
        if (
          !starterChosenForTurnRef.current ||
          starterCategoryRef.current === "neutral"
        ) {
          const activeProfile = profilesRef.current.find(
            (p) => p.id === selectedProfileId
          );
          const instantStarter = selectProfessionalStarter({
            text: combinedText,
            recentPhrases: recentStartersRef.current,
            formality: activeProfile?.formality_level,
            complexity: activeProfile?.english_complexity,
          });
          if (
            instantStarter &&
            (!starterChosenForTurnRef.current || instantStarter.category !== "neutral")
          ) {
            starterChosenForTurnRef.current = true;
            starterCategoryRef.current = instantStarter.category;
            recentStartersRef.current = [
              ...recentStartersRef.current.slice(-5),
              instantStarter.phrase,
            ];
            setStarterPhrase(instantStarter);
          }
        }

        if (decision.shouldTrigger) {
          const holdMs = computeFinalizeHoldMs(combinedText, {
            turboMode: turboHoldRef.current,
            speechFinal: event.speechFinal,
          });
          const skipStageABeforeFastFinalize =
            turboHoldRef.current && holdMs <= 200;

          if (
            !stageADraftedRef.current &&
            !lowBandwidthRef.current &&
            !skipStageABeforeFastFinalize
          ) {
            stageADraftedRef.current = true;
            meaningfulPhraseAtRef.current = performance.now();
            void triggerAIResponse(combinedText, {
              isPartial: true,
              stage: "instant_draft",
              speaker,
              startedMs: turnStartedMs,
              detectedTopic: decision.detectedTopic,
            });
          }

          finalizeTimerRef.current = setTimeout(() => {
            finalizeTimerRef.current = null;
            stageADraftedRef.current = false;
            starterChosenForTurnRef.current = false;
            starterCategoryRef.current = null;
            speechOnsetAtRef.current = null;
            completedQuestionAtRef.current = performance.now();

            void triggerAIResponse(combinedText, {
              isPartial: false,
              stage: "finalize",
              speaker,
              startedMs: turnStartedMs,
              detectedTopic: decision.detectedTopic,
            });
          }, holdMs);
        }
      }
    },
    [elapsedMs, selectedProfileId, triggerAIResponse]
  );

  const testMicrophonePermission = async () => {
    setError(null);
    try {
      const probe = new LiveAudioCapture();
      await probe.start("microphone", selectedDeviceId || undefined, {
        onLevel: (lvl) => updateAudioMeterDom(lvl),
        onPcmChunk: () => {},
        onError: (msg) => setError(msg),
      });
      setMicPermission("granted");
      const updatedDevices = await listMicrophoneDevices();
      setDevices(updatedDevices);
      setTimeout(() => {
        void probe.stop();
        updateAudioMeterDom(0);
      }, 1500);
    } catch (err) {
      setMicPermission("denied");
      setError(
        err instanceof Error ? err.message : "Microphone permission denied."
      );
    }
  };

  const startLiveSession = async () => {
    if (!selectedProfileId) {
      setError("Please select an AI profile before starting a live session.");
      return;
    }
    if (!navigator.onLine) {
      setError("An active internet connection is required for live AI responses.");
      return;
    }

    setError(null);
    setTurns([]);
    setPartialText("");
    setAiResponse("");
    setAiPhase("idle");
    setDetectedTopic("");
    setStarterPhrase(null);
    setFactsUsed([]);
    setLatency({});
    setElapsedMs(0);
    setMemoryState(createInitialSessionMemory());
    lastDraftInputRef.current = "";
    activeDraftInputRef.current = "";
    stageADraftedRef.current = false;
    stageAInputRef.current = "";
    preliminaryDraftRef.current = "";
    starterChosenForTurnRef.current = false;
    starterCategoryRef.current = null;
    recentStartersRef.current = [];
    if (starterTimerRef.current) {
      clearTimeout(starterTimerRef.current);
      starterTimerRef.current = null;
    }
    if (finalizeTimerRef.current) {
      clearTimeout(finalizeTimerRef.current);
      finalizeTimerRef.current = null;
    }
    lastFinalTurnMetaRef.current = null;
    speechOnsetAtRef.current = null;
    meaningfulPhraseAtRef.current = null;
    completedQuestionAtRef.current = null;

    try {
      // 1. Create live session record in backend if transcript saving enabled
      if (settings?.save_transcripts !== false) {
        const res = await fetch("/api/live/sessions", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            profileId: selectedProfileId,
            sttProvider,
            aiProvider,
            aiModel,
            inputLanguage,
            responseLanguage,
            responseStyle,
          }),
        });
        const data = (await res.json()) as {
          session?: { id: string };
          error?: string;
        };
        if (!res.ok || !data.session) {
          throw new Error(data.error || "Failed to initialize live session.");
        }
        setSessionId(data.session.id);
        sessionIdRef.current = data.session.id;
      }

      // 2. Start Speech Recognition adapter
      const handleWsSttStatus = (
        status: "connecting" | "connected" | "reconnecting" | "disconnected"
      ) => {
        setWsStatus(status);
        if (status === "connected") {
          setError((prev) =>
            prev && /speech|microphone|reconnect/i.test(prev) ? null : prev
          );
        }
      };

      let client: SpeechRecognitionClient;
      if (sttProvider === "browser_speech") {
        client = new BrowserSpeechRecognitionClient(inputLanguage, {
          onEvent: handleTranscriptEvent,
          onStatusChange: handleWsSttStatus,
        });
      } else if (
        sttProvider === "openai_whisper" ||
        sttProvider === "groq_whisper"
      ) {
        client = new WhisperChunkedSpeechClient(
          inputLanguage,
          {
            onEvent: handleTranscriptEvent,
            onStatusChange: handleWsSttStatus,
          },
          sttProvider
        );
      } else {
        if (!isSupabaseConfigured()) {
          throw new Error("Supabase auth token required for WebSocket STT relay.");
        }
        const supabase = createClient();
        const {
          data: { session },
        } = await supabase.auth.getSession();
        const token = session?.access_token;
        if (!token) {
          throw new Error("Your login session expired. Please sign in again.");
        }
        const wsUrl =
          process.env.NEXT_PUBLIC_WS_URL?.trim() || "ws://localhost:3001";
        client = new WebSocketSpeechClient(
          wsUrl,
          token,
          sttProvider,
          inputLanguage,
          {
            onEvent: handleTranscriptEvent,
            onStatusChange: handleWsSttStatus,
          }
        );
      }

      await client.start();
      speechClientRef.current = client;

      // 3. Start browser audio capture only for STT adapters that consume PCM16 frames
      // (BrowserSpeechRecognitionClient manages the mic directly; opening a second getUserMedia
      // stream causes mobile/driver mic conflicts that silently abort SpeechRecognition).
      lastSpeechEnergyAtRef.current = Date.now();
      if (client.pushAudio) {
        const capture = new LiveAudioCapture();
        await capture.start(audioSource, selectedDeviceId || undefined, {
          onLevel: (lvl) => {
            if (!pausedRef.current) updateAudioMeterDom(lvl);
          },
          onPcmChunk: (pcm16) => {
            if (
              !pausedRef.current &&
              speechClientRef.current?.pushAudio &&
              shouldForwardAudioChunk({
                lowBandwidthMode: lowBandwidthRef.current,
                lastSpeechEnergyAtMs: lastSpeechEnergyAtRef.current,
                nowMs: Date.now(),
              })
            ) {
              speechClientRef.current.pushAudio(pcm16);
            }
          },
          onError: (msg) => setError(msg),
        });
        audioCaptureRef.current = capture;
        setMicPermission("granted");
      }
      setSessionActive(true);
      setPaused(false);

      // Request mobile screen wake lock gracefully if supported
      if ("wakeLock" in navigator) {
        try {
          const wl = await (
            navigator as unknown as {
              wakeLock: { request: (type: "screen") => Promise<{ release: () => Promise<void> }> };
            }
          ).wakeLock.request("screen");
          wakeLockRef.current = wl;
        } catch {
          // Optional capability
        }
      }
    } catch (err) {
      await stopLiveSession(false);
      setError(
        err instanceof Error ? err.message : "Unable to start live session."
      );
    }
  };

  const stopLiveSession = async (finalizeBackend = true) => {
    if (draftDebounceRef.current) {
      clearTimeout(draftDebounceRef.current);
      draftDebounceRef.current = null;
    }
    if (starterTimerRef.current) {
      clearTimeout(starterTimerRef.current);
      starterTimerRef.current = null;
    }
    if (finalizeTimerRef.current) {
      clearTimeout(finalizeTimerRef.current);
      finalizeTimerRef.current = null;
    }
    lastFinalTurnMetaRef.current = null;
    aiAbortRef.current?.abort();
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
    setSpeaking(false);

    if (audioCaptureRef.current) {
      await audioCaptureRef.current.stop();
      audioCaptureRef.current = null;
    }
    if (speechClientRef.current) {
      await speechClientRef.current.stop();
      speechClientRef.current = null;
    }
    if (wakeLockRef.current) {
      await wakeLockRef.current.release().catch(() => {});
      wakeLockRef.current = null;
    }

    setSessionActive(false);
    setPaused(false);
    updateAudioMeterDom(0);
    setWsStatus("disconnected");

    if (finalizeBackend && sessionIdRef.current) {
      await fetch(`/api/live/sessions/${sessionIdRef.current}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: "ended" }),
      }).catch(() => {});
    }
  };

  const toggleFloatingOverlay = async () => {
    if (pipWindowRef.current && !pipWindowRef.current.closed) {
      pipWindowRef.current.close();
      pipWindowRef.current = null;
      setPipContainer(null);
      return;
    }

    const docPip = (
      window as unknown as {
        documentPictureInPicture?: {
          requestWindow: (opts: { width: number; height: number }) => Promise<Window>;
        };
      }
    ).documentPictureInPicture;

    if (!docPip) {
      setCompactMode(true);
      return;
    }

    try {
      const pipWin = await docPip.requestWindow({ width: 700, height: 290 });
      pipWin.document.documentElement.className = "dark";
      pipWin.document.title = "Live Copilot Overlay";

      // Copy active stylesheets into floating PiP window for crisp Tailwind styling
      Array.from(document.styleSheets).forEach((sheet) => {
        try {
          if (sheet.href) {
            const link = pipWin.document.createElement("link");
            link.rel = "stylesheet";
            link.href = sheet.href;
            pipWin.document.head.appendChild(link);
          } else if (sheet.cssRules) {
            const style = pipWin.document.createElement("style");
            style.textContent = Array.from(sheet.cssRules)
              .map((r) => r.cssText)
              .join("\n");
            pipWin.document.head.appendChild(style);
          }
        } catch {
          // Ignore cross-origin stylesheet errors
        }
      });

      const mount = pipWin.document.createElement("div");
      pipWin.document.body.style.margin = "0";
      pipWin.document.body.style.background = "#09090b";
      pipWin.document.body.appendChild(mount);

      pipWindowRef.current = pipWin;
      setPipContainer(mount);

      pipWin.addEventListener("pagehide", () => {
        pipWindowRef.current = null;
        setPipContainer(null);
      });
    } catch {
      setCompactMode(true);
    }
  };

  useEffect(() => {
    return () => {
      if (pipWindowRef.current && !pipWindowRef.current.closed) {
        pipWindowRef.current.close();
      }
      void stopLiveSession(false);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleCopySuggestion = async () => {
    if (!aiResponse) return;
    await navigator.clipboard.writeText(aiResponse);
    setCopied(true);
    setTimeout(() => setCopied(false), 1400);
  };

  const toggleSpeakDraft = () => {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) {
      setError("Text-to-speech is not supported in this browser.");
      return;
    }

    if (speaking) {
      window.speechSynthesis.cancel();
      setSpeaking(false);
      return;
    }

    const textToSpeak = (aiResponse || starterPhrase?.phrase || "").trim();
    if (!textToSpeak) return;

    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(textToSpeak);
    utterance.lang = "en-US";
    utterance.rate = 1.0;
    utterance.onend = () => setSpeaking(false);
    utterance.onerror = () => setSpeaking(false);
    setSpeaking(true);
    window.speechSynthesis.speak(utterance);
  };

  const handleRewrite = (
    mode: "shorten" | "professional" | "simple" | "regenerate"
  ) => {
    const latestTurn = turns[turns.length - 1];
    const sourceText = latestTurn?.text || partialText;
    if (!sourceText) return;
    void triggerAIResponse(sourceText, {
      isPartial: false,
      stage: "finalize",
      speaker: latestTurn?.speaker || "Speaker",
      startedMs: latestTurn?.startedMs ?? elapsedMs,
      detectedTopic: detectedTopic || undefined,
      rewriteMode: mode,
    });
  };

  const currentProviderCatalog = AI_PROVIDER_CATALOG.find(
    (p) => p.id === aiProvider
  );
  const currentSttCatalog = STT_PROVIDER_CATALOG.find(
    (s) => s.id === sttProvider
  );
  const hasAiConfig = apiConfigs.some((c) => c.category === "ai" && c.is_active);

  if (loadingInit) {
    return <LoadingState label="Preparing Live Conversation Room..." />;
  }

  return (
    <div className="space-y-4">
      <PageHeader
        title="Live Conversation Room"
        description="Real-time speech transcription and profile-grounded spoken phrasing."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setTurboHoldMode((v) => !v)}
              className={`inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition-colors duration-150 ${
                turboHoldMode
                  ? "border-[var(--positive-border)] bg-[var(--positive-muted)] text-[var(--positive)]"
                  : "border-border-subtle bg-surface-2 text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              }`}
              title="Trigger final AI draft in 100-150ms when speech stops instead of waiting 800-1400ms"
            >
              <Zap className="h-3.5 w-3.5" strokeWidth={1.5} />
              {turboHoldMode ? "Turbo: 120ms" : "Turbo: Off"}
            </button>

            <button
              type="button"
              onClick={() => setLowBandwidthMode((v) => !v)}
              className={`inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition-colors duration-150 ${
                lowBandwidthMode
                  ? "border-[var(--warning-border)] bg-[var(--warning-muted)] text-[var(--warning)]"
                  : "border-border-subtle bg-surface-2 text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              }`}
              title="Silence-gate audio uploads and skip partial preview requests to save bandwidth"
            >
              <Gauge className="h-3.5 w-3.5" strokeWidth={1.5} />
              {lowBandwidthMode ? "Low bandwidth: On" : "Low bandwidth"}
            </button>

            <button
              type="button"
              onClick={() => setCompactMode((v) => !v)}
              className="btn-secondary h-8 px-2.5 text-xs"
            >
              <Minimize2 className="h-3.5 w-3.5" strokeWidth={1.5} />
              {compactMode ? "Full view" : "Compact view"}
            </button>

            {pipSupported && (
              <button
                type="button"
                onClick={() => void toggleFloatingOverlay()}
                className="btn-secondary h-8 px-2.5 text-xs"
                title="Open always-on-top mini overlay over Google Meet or Chrome"
              >
                <PictureInPicture2 className="h-3.5 w-3.5 text-[var(--text-secondary)]" strokeWidth={1.5} />
                {pipContainer ? "Close overlay" : "Float overlay"}
              </button>
            )}

            <span
              className={`inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs ${
                isOnline
                  ? "border-border-subtle bg-surface-2 text-[var(--text-secondary)]"
                  : "border-[var(--negative-border)] bg-[var(--negative-muted)] text-[var(--negative)]"
              }`}
            >
              {isOnline ? (
                <Wifi className="h-3.5 w-3.5 text-[var(--positive)]" strokeWidth={1.5} />
              ) : (
                <WifiOff className="h-3.5 w-3.5" strokeWidth={1.5} />
              )}
              {isOnline ? "Online" : "Offline"}
            </span>

            {sessionActive && (
              <span className="inline-flex h-8 items-center gap-2 rounded-lg border border-border-strong bg-surface-2 px-3 font-mono text-xs tabular-nums text-[var(--text-primary)]">
                <span className="status-dot bg-[var(--accent)]" aria-hidden="true" />
                Listening · {formatDurationMs(elapsedMs)}
              </span>
            )}
          </div>
        }
      />

      {settings?.show_consent_notice !== false && (
        <div className="card-muted flex items-start gap-2.5 px-4 py-2.5 text-xs text-[var(--text-secondary)]">
          <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-[var(--text-muted)]" strokeWidth={1.5} />
          <span>
            <strong className="font-medium text-[var(--text-primary)]">Participant transparency:</strong>{" "}
            Audio is processed in real time by{" "}
            <strong className="font-medium text-[var(--text-primary)]">{currentSttCatalog?.name}</strong>{" "}
            and never stored as raw audio. Ensure participants are informed before starting transcription.
          </span>
        </div>
      )}

      {!hasAiConfig && (
        <div className="card-muted flex flex-wrap items-center justify-between gap-2 border-[var(--warning-border)] px-4 py-2.5 text-xs text-[var(--warning)]">
          <span>
            No AI API key saved in API Settings yet (unless configured in server env).
          </span>
          <Link href="/settings/api" className="font-medium underline">
            Configure API keys
          </Link>
        </div>
      )}

      {error && (
        <ErrorBanner
          message={error}
          onRetry={sessionActive ? undefined : startLiveSession}
        />
      )}

      {pipContainer &&
        createPortal(
          <CompactOverlay
            turns={turns}
            partialText={partialText}
            partialSpeaker={partialSpeaker}
            starterPhrase={starterPhrase}
            aiResponse={aiResponse}
            aiPhase={aiPhase}
            detectedTopic={detectedTopic}
            sessionActive={sessionActive}
            paused={paused}
            elapsedMs={elapsedMs}
            canStart={Boolean(selectedProfileId)}
            copied={copied}
            speaking={speaking}
            isFloatingWindow
            onStart={startLiveSession}
            onTogglePause={() => setPaused((p) => !p)}
            onStop={() => void stopLiveSession(true)}
            onCopy={handleCopySuggestion}
            onToggleSpeak={toggleSpeakDraft}
          />,
          pipContainer
        )}

      {compactMode ? (
        <CompactOverlay
          turns={turns}
          partialText={partialText}
          partialSpeaker={partialSpeaker}
          starterPhrase={starterPhrase}
          aiResponse={aiResponse}
          aiPhase={aiPhase}
          detectedTopic={detectedTopic}
          sessionActive={sessionActive}
          paused={paused}
          elapsedMs={elapsedMs}
          canStart={Boolean(selectedProfileId)}
          copied={copied}
          speaking={speaking}
          onStart={startLiveSession}
          onTogglePause={() => setPaused((p) => !p)}
          onStop={() => void stopLiveSession(true)}
          onCopy={handleCopySuggestion}
          onToggleSpeak={toggleSpeakDraft}
          onExitCompact={() => setCompactMode(false)}
        />
      ) : (
        <>
          {/* Mobile Primary Mic Control & Tab Switcher */}
          <div className="flex flex-col gap-3 lg:hidden">
            <div className="card flex items-center justify-between gap-3 p-3">
              {!sessionActive ? (
                <button
                  type="button"
                  disabled={!selectedProfileId}
                  onClick={startLiveSession}
                  className="btn-primary flex-1 py-3 text-sm"
                >
                  <Radio className="h-4 w-4" strokeWidth={1.5} />
                  Start live session
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={() => setPaused((p) => !p)}
                    className="btn-secondary flex-1 py-3"
                  >
                    {paused ? (
                      <Play className="h-4 w-4" strokeWidth={1.5} />
                    ) : (
                      <Pause className="h-4 w-4" strokeWidth={1.5} />
                    )}
                    {paused ? "Resume" : "Pause"}
                  </button>
                  <button
                    type="button"
                    onClick={() => void stopLiveSession(true)}
                    className="inline-flex flex-1 items-center justify-center gap-2 rounded-lg border border-[var(--negative-border)] bg-[var(--negative-muted)] px-4 py-3 text-sm font-medium text-[var(--negative)] hover:bg-surface-3 transition-colors duration-150"
                  >
                    <Square className="h-4 w-4" strokeWidth={1.5} />
                    Stop
                  </button>
                </>
              )}
            </div>

            <div className="grid grid-cols-4 gap-1 rounded-xl border border-border-subtle bg-surface-0 p-1 text-xs">
              {(
                [
                  ["split", "Split"],
                  ["transcript", "Transcript"],
                  ["response", "Reply"],
                  ["memory", "Setup"],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setMobileTab(id)}
                  className={`rounded-lg py-2 font-medium transition-colors duration-150 ${
                    mobileTab === id
                      ? "bg-surface-3 text-[var(--text-primary)]"
                      : "text-[var(--text-secondary)]"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          {/* Desktop 3-Panel / Mobile Adaptive Layout */}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
            {/* LEFT PANEL: Session Setup, Mic Level & Performance */}
            <div
              className={`space-y-4 lg:col-span-3 ${
                mobileTab === "memory" ? "block" : "hidden lg:block"
              }`}
            >
              <div className="card p-4 space-y-3">
                <h2 className="text-xs font-medium text-[var(--text-secondary)]">
                  Session setup
                </h2>

                <div>
                  <label
                    htmlFor="live-profile"
                    className="mb-1 block text-xs text-[var(--text-secondary)]"
                  >
                    AI profile
                  </label>
                  <select
                    id="live-profile"
                    disabled={sessionActive}
                    value={selectedProfileId}
                    onChange={(e) => setSelectedProfileId(e.target.value)}
                    className="input-field text-xs"
                  >
                    {profiles.length === 0 && <option value="">No profiles</option>}
                    {profiles.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label
                    htmlFor="live-stt"
                    className="mb-1 block text-xs text-[var(--text-secondary)]"
                  >
                    Speech recognition
                  </label>
                  <select
                    id="live-stt"
                    disabled={sessionActive}
                    value={sttProvider}
                    onChange={(e) => setSttProvider(e.target.value as STTProviderId)}
                    className="input-field text-xs"
                  >
                    {STT_PROVIDER_CATALOG.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label
                      htmlFor="live-input-lang"
                      className="mb-1 block text-xs text-[var(--text-secondary)]"
                    >
                      Input lang
                    </label>
                    <select
                      id="live-input-lang"
                      disabled={sessionActive}
                      value={inputLanguage}
                      onChange={(e) => setInputLanguage(e.target.value)}
                      className="input-field text-xs"
                    >
                      {(currentSttCatalog?.supportedLanguages ?? []).map((l) => (
                        <option key={l.code} value={l.code}>
                          {l.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label
                      htmlFor="live-response-lang"
                      className="mb-1 block text-xs text-[var(--text-secondary)]"
                    >
                      Response lang
                    </label>
                    <select
                      id="live-response-lang"
                      value={responseLanguage}
                      onChange={(e) => setResponseLanguage(e.target.value)}
                      className="input-field text-xs"
                    >
                      <option value="English">English</option>
                      <option value="Simple English">Simple English</option>
                      <option value="English (Indian Context)">English (India)</option>
                    </select>
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="live-style"
                    className="mb-1 block text-xs text-[var(--text-secondary)]"
                  >
                    Response style
                  </label>
                  <select
                    id="live-style"
                    value={responseStyle}
                    onChange={(e) => setResponseStyle(e.target.value)}
                    className="input-field text-xs"
                  >
                    <option value="natural_spoken">Natural spoken</option>
                    <option value="concise">Crisp &amp; brief</option>
                    <option value="executive">Executive</option>
                    <option value="simple_english">Simple English</option>
                  </select>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label
                      htmlFor="live-ai-provider"
                      className="mb-1 block text-xs text-[var(--text-secondary)]"
                    >
                      AI provider
                    </label>
                    <select
                      id="live-ai-provider"
                      value={aiProvider}
                      onChange={(e) => {
                        const next = e.target.value as AIProviderId;
                        setAiProvider(next);
                        const savedCfg = apiConfigs.find(
                          (c) => c.category === "ai" && c.provider === next
                        );
                        const cat = AI_PROVIDER_CATALOG.find((p) => p.id === next);
                        setAiModel(
                          savedCfg?.default_model || cat?.defaultModel || "gpt-4o-mini"
                        );
                      }}
                      className="input-field text-xs"
                    >
                      {AI_PROVIDER_CATALOG.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label
                      htmlFor="live-ai-model"
                      className="mb-1 block text-xs text-[var(--text-secondary)]"
                    >
                      Model
                    </label>
                    <select
                      id="live-ai-model"
                      value={aiModel}
                      onChange={(e) => setAiModel(e.target.value)}
                      className="input-field text-xs"
                    >
                      {aiModel &&
                        !(currentProviderCatalog?.models ?? []).some(
                          (m) => m.id === aiModel
                        ) && (
                          <option value={aiModel}>{aiModel} (Saved)</option>
                        )}
                      {(currentProviderCatalog?.models ?? []).map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.label}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="live-audio-source"
                    className="mb-1 block text-xs text-[var(--text-secondary)]"
                  >
                    Audio source
                  </label>
                  <select
                    id="live-audio-source"
                    disabled={sessionActive}
                    value={audioSource}
                    onChange={(e) => setAudioSource(e.target.value as AudioSourceType)}
                    className="input-field text-xs"
                  >
                    <option value="microphone">Microphone (in-person / calls)</option>
                    <option value="display_audio">Tab / meeting audio (desktop)</option>
                  </select>
                </div>

                {audioSource === "microphone" && devices.length > 0 && (
                  <div>
                    <label
                      htmlFor="live-mic-device"
                      className="mb-1 block text-xs text-[var(--text-secondary)]"
                    >
                      Microphone device
                    </label>
                    <select
                      id="live-mic-device"
                      disabled={sessionActive}
                      value={selectedDeviceId}
                      onChange={(e) => setSelectedDeviceId(e.target.value)}
                      className="input-field text-xs"
                    >
                      {devices.map((d) => (
                        <option key={d.deviceId} value={d.deviceId}>
                          {d.label}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                {/* Audio Level Meter */}
                <div className="space-y-1.5 pt-1">
                  <div className="flex items-center justify-between text-xs text-[var(--text-muted)]">
                    <span>Input level</span>
                    <span>
                      {micPermission === "granted"
                        ? "Ready"
                        : micPermission === "denied"
                          ? "Denied"
                          : "Untested"}
                    </span>
                  </div>
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-surface-3">
                    <div
                      ref={audioBarRef}
                      className="h-full rounded-full bg-[var(--accent)] transition-[width] duration-75"
                      style={{ width: "0%" }}
                    />
                  </div>
                </div>

                {/* Desktop Session Start / Stop Buttons */}
                <div className="hidden lg:flex flex-col gap-2 pt-2">
                  {!sessionActive ? (
                    <>
                      <button
                        type="button"
                        disabled={!selectedProfileId}
                        onClick={startLiveSession}
                        className="btn-primary w-full py-2.5"
                      >
                        <Radio className="h-4 w-4" strokeWidth={1.5} />
                        Start live session
                      </button>
                      <button
                        type="button"
                        onClick={testMicrophonePermission}
                        className="btn-secondary w-full py-2 text-xs"
                      >
                        <Mic className="h-3.5 w-3.5" strokeWidth={1.5} />
                        Check microphone
                      </button>
                    </>
                  ) : (
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => setPaused((p) => !p)}
                        className="btn-secondary flex-1"
                      >
                        {paused ? (
                          <Play className="h-4 w-4" strokeWidth={1.5} />
                        ) : (
                          <Pause className="h-4 w-4" strokeWidth={1.5} />
                        )}
                        {paused ? "Resume" : "Pause"}
                      </button>
                      <button
                        type="button"
                        onClick={() => void stopLiveSession(true)}
                        className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg border border-[var(--negative-border)] bg-[var(--negative-muted)] px-3 py-2 text-sm font-medium text-[var(--negative)] hover:bg-surface-3 transition-colors duration-150"
                      >
                        <Square className="h-4 w-4" strokeWidth={1.5} />
                        Stop
                      </button>
                    </div>
                  )}
                </div>
              </div>

              {/* Rolling Conversation Memory & Live Telemetry */}
              <div className="card p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <h2 className="text-xs font-medium text-[var(--text-secondary)]">
                    Latency &amp; memory
                  </h2>
                  <span
                    className={`rounded-md px-2 py-0.5 font-mono text-xs ${
                      wsStatus === "connected"
                        ? "bg-[var(--positive-muted)] text-[var(--positive)]"
                        : wsStatus === "reconnecting" || wsStatus === "connecting"
                          ? "bg-[var(--warning-muted)] text-[var(--warning)]"
                          : "bg-surface-3 text-[var(--text-muted)]"
                    }`}
                  >
                    {wsStatus}
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div className="rounded-lg bg-surface-3 px-2.5 py-2">
                    <p className="text-[11px] text-[var(--text-muted)]">Speech → Text</p>
                    <p className="mt-0.5 font-mono text-xs font-medium tabular-nums">
                      {latency.speechToTranscriptMs !== undefined
                        ? `${latency.speechToTranscriptMs}ms`
                        : latency.sttDelayMs !== undefined
                          ? `${latency.sttDelayMs}ms`
                          : "—"}
                    </p>
                  </div>
                  <div className="rounded-lg bg-surface-3 px-2.5 py-2">
                    <p className="text-[11px] text-[var(--text-muted)]">First draft</p>
                    <p className="mt-0.5 font-mono text-xs font-medium tabular-nums">
                      {latency.phraseToFirstDraftMs !== undefined
                        ? `${latency.phraseToFirstDraftMs}ms`
                        : "—"}
                    </p>
                  </div>
                  <div className="rounded-lg bg-surface-3 px-2.5 py-2">
                    <p className="text-[11px] text-[var(--text-muted)]">AI first token</p>
                    <div className="mt-0.5 flex items-center gap-1.5">
                      <p className="font-mono text-xs font-medium tabular-nums">
                        {latency.aiTtftMs !== undefined ? `${latency.aiTtftMs}ms` : "—"}
                      </p>
                      {latency.cachedFastHit && (
                        <span className="rounded bg-[var(--positive-muted)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--positive)]">
                          Cached
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="rounded-lg bg-surface-3 px-2.5 py-2">
                    <p className="text-[11px] text-[var(--text-muted)]">Finalized</p>
                    <p className="mt-0.5 font-mono text-xs font-medium tabular-nums">
                      {latency.questionToFinalizedMs !== undefined
                        ? `${latency.questionToFinalizedMs}ms`
                        : "—"}
                    </p>
                  </div>
                  <div className="rounded-lg bg-surface-3 px-2.5 py-2">
                    <p className="text-[11px] text-[var(--text-muted)]">Total turn</p>
                    <p className="mt-0.5 font-mono text-xs font-medium tabular-nums">
                      {latency.endToEndMs !== undefined ? `${latency.endToEndMs}ms` : "—"}
                    </p>
                  </div>
                  <div className="rounded-lg bg-surface-3 px-2.5 py-2">
                    <p className="text-[11px] text-[var(--text-muted)]">Failures / Retries</p>
                    <p className="mt-0.5 font-mono text-xs font-medium tabular-nums">
                      {latency.apiFailures ?? 0} / {latency.retryCount ?? 0}
                    </p>
                  </div>
                </div>

                {failoverNotice && (
                  <p className="rounded-md border border-[var(--warning-border)] bg-[var(--warning-muted)] px-2.5 py-1 text-[11px] font-medium text-[var(--warning)]">
                    {failoverNotice}
                  </p>
                )}

                {latency.contextRetrievalMs !== undefined && (
                  <p className="text-xs text-[var(--text-muted)]">
                    Context lookup:{" "}
                    <span className="font-mono tabular-nums text-[var(--text-secondary)]">
                      {latency.contextRetrievalMs}ms
                    </span>
                  </p>
                )}

                <div className="space-y-1.5 text-xs">
                  <p className="text-[var(--text-muted)]">
                    Turns tracked:{" "}
                    <span className="font-mono font-medium tabular-nums text-[var(--text-primary)]">
                      {memoryState.turnCount}
                    </span>
                  </p>
                  {memoryState.rollingSummary && (
                    <p className="line-clamp-4 text-xs text-[var(--text-secondary)]">
                      {memoryState.rollingSummary}
                    </p>
                  )}
                </div>
              </div>
            </div>

            {/* CENTER PANEL: Real-Time Live Transcript */}
            <div
              className={`card flex flex-col overflow-hidden lg:col-span-4 lg:h-[calc(100dvh-13.5rem)] min-h-0 ${
                mobileTab === "split" || mobileTab === "transcript"
                  ? "h-[38vh] lg:h-[calc(100dvh-13.5rem)]"
                  : "hidden lg:flex"
              }`}
            >
              <div className="flex items-center justify-between border-b border-border-subtle px-4 py-3">
                <div className="flex items-center gap-2">
                  {sessionActive && !paused ? (
                    <Mic className="h-4 w-4 text-[var(--accent-text)]" strokeWidth={1.5} />
                  ) : (
                    <MicOff className="h-4 w-4 text-[var(--text-muted)]" strokeWidth={1.5} />
                  )}
                  <h2 className="text-sm font-medium">Live transcript</h2>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setTurns([]);
                    setPartialText("");
                  }}
                  className="btn-ghost px-2 py-1 text-xs"
                >
                  <Eraser className="h-3.5 w-3.5" strokeWidth={1.5} />
                  Clear
                </button>
              </div>

              <div
                ref={transcriptScrollRef}
                className="min-h-0 flex-1 space-y-2.5 overflow-y-auto p-4"
              >
                {turns.length === 0 && !partialText && (
                  <div className="py-12 text-center text-xs text-[var(--text-muted)]">
                    {sessionActive
                      ? "Listening for speech. Partial phrases and finalized sentences appear here."
                      : "Start a live session to stream audio and view transcripts."}
                  </div>
                )}

                <TranscriptTurnsList
                  turns={turns}
                  onDraftReply={(turn) =>
                    void triggerAIResponse(turn.text, {
                      isPartial: false,
                      stage: "finalize",
                      speaker: turn.speaker,
                      startedMs: turn.startedMs,
                      detectedTopic: detectedTopic || undefined,
                    })
                  }
                />

                {partialText && (
                  <div className="rounded-lg border border-dashed border-border-strong bg-surface-3 p-3">
                    <div className="mb-1 flex items-center justify-between text-xs">
                      <span className="font-medium text-[var(--accent-text)]">
                        {partialSpeaker}
                      </span>
                      <span className="status-dot bg-[var(--accent)]" aria-hidden="true" />
                    </div>
                    <p className="text-sm text-[var(--text-secondary)]">
                      {partialText}
                    </p>
                  </div>
                )}
              </div>
            </div>

            {/* RIGHT PANEL: Prominent Streaming AI Response Copilot */}
            <div
              className={`card flex flex-col overflow-hidden lg:col-span-5 lg:h-[calc(100dvh-13.5rem)] min-h-0 ${
                mobileTab === "split" || mobileTab === "response"
                  ? "min-h-[38vh] lg:h-[calc(100dvh-13.5rem)]"
                  : "hidden lg:flex"
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-subtle px-4 py-3">
                <div className="flex items-center gap-2">
                  <span
                    className={`status-dot ${
                      aiPhase === "drafting_preview" || aiPhase === "refining_final"
                        ? "bg-[var(--accent)]"
                        : aiPhase === "finalized"
                          ? "bg-[var(--positive)]"
                          : "bg-[var(--text-muted)]"
                    }`}
                    aria-hidden="true"
                  />
                  <h2 className="text-sm font-medium">Suggested response</h2>
                  {detectedTopic && (
                    <span className="rounded-md bg-surface-3 px-2 py-0.5 text-xs text-[var(--text-secondary)]">
                      {detectedTopic}
                    </span>
                  )}
                </div>

                <div>
                  {aiPhase === "drafting_preview" && (
                    <span className="inline-flex items-center gap-1.5 rounded-md bg-[var(--warning-muted)] px-2 py-0.5 text-xs font-medium text-[var(--warning)]">
                      <Loader2 className="h-3 w-3 animate-spin" strokeWidth={1.5} />
                      Drafting preview
                    </span>
                  )}
                  {aiPhase === "preview_ready" && (
                    <span className="inline-flex items-center gap-1.5 rounded-md bg-[var(--warning-muted)] px-2 py-0.5 text-xs font-medium text-[var(--warning)]">
                      Preliminary preview
                    </span>
                  )}
                  {aiPhase === "refining_final" && (
                    <span className="inline-flex items-center gap-1.5 rounded-md bg-[var(--accent-muted)] px-2 py-0.5 text-xs font-medium text-[var(--accent-text)]">
                      <Loader2 className="h-3 w-3 animate-spin" strokeWidth={1.5} />
                      Refining response
                    </span>
                  )}
                  {aiPhase === "finalized" && (
                    <span className="inline-flex items-center gap-1.5 rounded-md bg-[var(--positive-muted)] px-2 py-0.5 text-xs font-medium text-[var(--positive)]">
                      <CheckCircle2 className="h-3 w-3" strokeWidth={1.5} />
                      Finalized
                    </span>
                  )}
                </div>
              </div>

              <div className="min-h-0 flex-1 overflow-y-auto p-5 space-y-4">
                {starterPhrase && (
                  <div className="rounded-lg border border-border-strong bg-surface-3 px-4 py-3">
                    <div className="mb-1 flex items-center justify-between text-xs">
                      <span className="font-medium text-[var(--accent-text)]">
                        Opening line · {starterPhrase.category}
                      </span>
                      <button
                        type="button"
                        onClick={() => setStarterPhrase(null)}
                        className="text-xs text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                      >
                        Dismiss
                      </button>
                    </div>
                    <p className="text-sm font-medium text-[var(--text-primary)]">
                      &ldquo;{starterPhrase.phrase}&rdquo;
                    </p>
                  </div>
                )}

                {!aiResponse && aiPhase === "idle" && !starterPhrase ? (
                  <div className="flex h-full flex-col items-center justify-center py-10 text-center">
                    <AlertCircle className="mb-2 h-5 w-5 text-[var(--text-muted)]" strokeWidth={1.5} />
                    <p className="text-sm font-medium text-[var(--text-secondary)]">
                      Waiting for conversation context
                    </p>
                    <p className="mt-1 max-w-sm text-xs text-[var(--text-muted)]">
                      Once spoken context arrives, suggested phrasing grounded in your profile appears here.
                    </p>
                  </div>
                ) : (
                  <div className="rounded-lg border border-border-strong bg-surface-3 p-4 sm:p-5">
                    <p className="mb-2 text-xs text-[var(--text-muted)]">
                      Spoken script
                    </p>
                    <p className="text-base leading-relaxed text-[var(--text-primary)] whitespace-pre-wrap sm:text-lg">
                      {aiResponse || "Generating response..."}
                    </p>
                  </div>
                )}

                {factsUsed.length > 0 && (
                  <div className="space-y-2">
                    <p className="text-xs text-[var(--text-muted)]">
                      Profile facts referenced
                    </p>
                    <div className="flex flex-wrap gap-1.5">
                      {factsUsed.map((fact, idx) => {
                        const meta = CLASSIFICATION_META[fact.classification];
                        return (
                          <span
                            key={`${fact.source_id}-${idx}`}
                            className={`rounded-md border px-2 py-0.5 text-xs ${
                              meta?.badgeClass ||
                              "border-border-subtle text-[var(--text-secondary)]"
                            }`}
                          >
                            {fact.title} · {meta?.shortLabel || fact.classification}
                          </span>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>

              {/* Response Controls */}
              <div className="flex flex-wrap items-center gap-2 border-t border-border-subtle bg-surface-0 px-4 py-3">
                <button
                  type="button"
                  disabled={!aiResponse}
                  onClick={handleCopySuggestion}
                  className="btn-primary h-8 px-3 text-xs"
                >
                  {copied ? (
                    <Check className="h-3.5 w-3.5" strokeWidth={1.5} />
                  ) : (
                    <Copy className="h-3.5 w-3.5" strokeWidth={1.5} />
                  )}
                  {copied ? "Copied" : "Copy"}
                </button>
                <button
                  type="button"
                  disabled={!aiResponse && !starterPhrase}
                  onClick={toggleSpeakDraft}
                  className={`h-8 px-2.5 text-xs ${
                    speaking
                      ? "inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent)] text-white font-medium"
                      : "btn-secondary"
                  }`}
                  title={speaking ? "Stop speaking" : "Speak generated draft aloud"}
                >
                  {speaking ? (
                    <VolumeX className="h-3.5 w-3.5" strokeWidth={1.5} />
                  ) : (
                    <Volume2 className="h-3.5 w-3.5" strokeWidth={1.5} />
                  )}
                  {speaking ? "Stop" : "Speak"}
                </button>
                <button
                  type="button"
                  disabled={turns.length === 0 && !partialText}
                  onClick={() => handleRewrite("regenerate")}
                  className="btn-secondary h-8 px-2.5 text-xs"
                >
                  <RefreshCw className="h-3.5 w-3.5" strokeWidth={1.5} />
                  Regenerate
                </button>
                <button
                  type="button"
                  disabled={turns.length === 0 && !partialText}
                  onClick={() => handleRewrite("shorten")}
                  className="btn-secondary h-8 px-2.5 text-xs"
                >
                  Shorten
                </button>
                <button
                  type="button"
                  disabled={turns.length === 0 && !partialText}
                  onClick={() => handleRewrite("professional")}
                  className="btn-secondary h-8 px-2.5 text-xs"
                >
                  Professional
                </button>
                <button
                  type="button"
                  disabled={turns.length === 0 && !partialText}
                  onClick={() => handleRewrite("simple")}
                  className="btn-secondary h-8 px-2.5 text-xs"
                >
                  Simple English
                </button>
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
