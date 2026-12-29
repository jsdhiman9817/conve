"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  Award,
  Building2,
  Check,
  Clock,
  Copy,
  Languages,
  Loader2,
  Mic,
  Pause,
  Play,
  RefreshCw,
  Send,
  SkipForward,
  Square,
  Trash2,
  UserCheck,
  Volume2,
  VolumeX,
  Zap,
} from "lucide-react";
import {
  EmptyState,
  ErrorBanner,
  LoadingState,
  PageHeader,
} from "@/components/ui/StateViews";
import { STT_PROVIDER_CATALOG } from "@/lib/ai/catalog";
import { LiveAudioCapture } from "@/lib/audio/capture";
import {
  fetchBootstrapData,
  getCachedBootstrapSnapshot,
} from "@/lib/cache/client-store";
import {
  evaluateSemanticCheckpoint,
  hasMaterialTopicShift,
  mergeStitchedUtterance,
  shouldStitchWithPreviousUtterance,
} from "@/lib/live/turn-detector";
import {
  computeInterviewerHoldMs,
  computeInterviewPhase,
  ENGLISH_LEVEL_OPTIONS,
  getLatestInterviewerQuestion,
  INTERVIEW_PHASES,
  INTERVIEW_STYLE_OPTIONS,
  parseInterviewerBrief,
  parseLiveInterviewerOutput,
  type AnswerReactionStatus,
  type CandidateScorecard,
  type EnglishLevelId,
  type InterviewPhaseId,
  type InterviewSessionMode,
  type InterviewStyleId,
} from "@/lib/mock/interviewer";
import {
  BrowserSpeechRecognitionClient,
  WebSocketSpeechClient,
  WhisperChunkedSpeechClient,
  type SpeechRecognitionClient,
} from "@/lib/speech/client-adapters";
import { consumeSSEStream } from "@/lib/streaming/sse-client";
import { createClient } from "@/lib/supabase/client";
import { isSupabaseConfigured } from "@/lib/supabase/config";
import { formatDurationMs, formatRelativeDate } from "@/lib/utils";
import type {
  AIProfile,
  APIConfigurationPublic,
  MockSession,
  MockTurn,
  STTProviderId,
  TranscriptEvent,
} from "@/types/domain";

const QUICK_ROLE_CHIPS = [
  "Technical Head",
  "Marketing Lead",
  "Community Manager",
  "Full-Stack Developer",
  "UI/UX Designer",
  "Campus Ambassador",
];

const PRACTICE_ROLE_CHIPS = [
  "Technical interviewer",
  "HR interviewer",
  "Corporate sponsor",
  "Startup founder",
  "Marketing manager",
];

const DURATION_OPTIONS = [10, 15, 20, 30, 45];

export default function MockMeetingsPage() {
  const [profiles, setProfiles] = useState<AIProfile[]>([]);
  const [apiConfigs, setApiConfigs] = useState<APIConfigurationPublic[]>([]);
  const [selectedProfileId, setSelectedProfileId] = useState("");
  const [sessions, setSessions] = useState<MockSession[]>([]);
  const [activeSession, setActiveSession] = useState<MockSession | null>(null);
  const [turns, setTurns] = useState<MockTurn[]>([]);

  // Interviewer setup details (free-text role so custom roles are never overridden)
  const [interviewMode, setInterviewMode] =
    useState<InterviewSessionMode>("host_interviewer");
  const [candidateName, setCandidateName] = useState("");
  const [roleApplied, setRoleApplied] = useState("");
  const [roleDescription, setRoleDescription] = useState("");
  const [personalFocus, setPersonalFocus] = useState(
    "Which college/year, current work or projects, weekly availability, and problem-solving mindset"
  );
  const [targetCompany, setTargetCompany] = useState("");
  const [companyEditedManually, setCompanyEditedManually] = useState(false);
  const [focusTopics, setFocusTopics] = useState("");
  const [durationMinutes, setDurationMinutes] = useState(15);
  const [interviewStyle, setInterviewStyle] =
    useState<InterviewStyleId>("realistic");
  const [englishLevel, setEnglishLevel] = useState<EnglishLevelId>("easy");
  const [allowHinglish, setAllowHinglish] = useState(true);
  const [scenarioNotes, setScenarioNotes] = useState("");

  // Live streaming speech + next-question generation state
  const [manualAnswer, setManualAnswer] = useState("");
  const [partialText, setPartialText] = useState("");
  const [liveBufferText, setLiveBufferText] = useState("");
  const [sttProvider, setSttProvider] = useState<STTProviderId>("browser_speech");
  const [inputLanguage, setInputLanguage] = useState("en-IN");
  const [listening, setListening] = useState(false);
  const [paused, setPaused] = useState(false);
  const [elapsedMs, setElapsedMs] = useState(0);
  const [sttStatus, setSttStatus] = useState<
    "disconnected" | "connecting" | "connected" | "reconnecting"
  >("disconnected");

  const [manualPhaseOverride, setManualPhaseOverride] =
    useState<InterviewPhaseId | null>(null);
  const [streamPhase, setStreamPhase] = useState<
    "idle" | "drafting_preview" | "preview_ready" | "streaming_next" | "ready"
  >("idle");
  const [previewQuestion, setPreviewQuestion] = useState("");
  const [streamingFinalQuestion, setStreamingFinalQuestion] = useState("");
  const [reactionStatus, setReactionStatus] =
    useState<AnswerReactionStatus>("followup");
  const [latestSignalNote, setLatestSignalNote] = useState("");
  const [streamTtftMs, setStreamTtftMs] = useState<number | null>(null);
  const [streamTotalMs, setStreamTotalMs] = useState<number | null>(null);

  const [scorecard, setScorecard] = useState<CandidateScorecard | null>(null);
  const [evaluating, setEvaluating] = useState(false);

  const [autoSpeakQuestion, setAutoSpeakQuestion] = useState(false);
  const [speakingQuestion, setSpeakingQuestion] = useState(false);
  const [copied, setCopied] = useState(false);

  const [loading, setLoading] = useState(true);
  const [starting, setStarting] = useState(false);
  const [skipping, setSkipping] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Refs for low-latency event handling without stale closures
  const speechClientRef = useRef<SpeechRecognitionClient | null>(null);
  const audioCaptureRef = useRef<LiveAudioCapture | null>(null);
  const audioBarRef = useRef<HTMLDivElement | null>(null);
  const aiAbortRef = useRef<AbortController | null>(null);
  const draftDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const finalizeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const ttsCooldownTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const transcriptEndRef = useRef<HTMLDivElement | null>(null);

  const activeSessionRef = useRef<MockSession | null>(null);
  const turnsRef = useRef<MockTurn[]>([]);
  const listeningRef = useRef(false);
  const pausedRef = useRef(false);
  const [turboHoldMode, setTurboHoldMode] = useState(true);
  const turboHoldRef = useRef(true);
  const ttsActiveRef = useRef(false);
  const autoSpeakRef = useRef(false);
  const stageADraftedRef = useRef(false);
  const lastDraftInputRef = useRef("");
  const activeDraftInputRef = useRef("");
  const pendingUtteranceRef = useRef<{
    text: string;
    finalizedAtMs: number;
  } | null>(null);

  activeSessionRef.current = activeSession;
  turnsRef.current = turns;
  listeningRef.current = listening;
  pausedRef.current = paused;
  turboHoldRef.current = turboHoldMode;
  autoSpeakRef.current = autoSpeakQuestion;

  const activeBrief = useMemo(
    () => parseInterviewerBrief(activeSession?.scenario_notes || ""),
    [activeSession?.scenario_notes]
  );

  const activeIsHostMode = activeBrief.interviewMode === "host_interviewer";

  const { questionTurn, questionNumber } = useMemo(
    () => getLatestInterviewerQuestion(turns),
    [turns]
  );

  const candidateTurnsCount = useMemo(
    () => turns.filter((t) => t.speaker === "user").length,
    [turns]
  );

  const pacing = useMemo(
    () =>
      computeInterviewPhase({
        elapsedMs,
        durationMinutes: activeBrief.durationMinutes || durationMinutes,
        candidateTurnsCount,
      }),
    [activeBrief.durationMinutes, candidateTurnsCount, durationMinutes, elapsedMs]
  );

  const effectivePhaseId: InterviewPhaseId =
    manualPhaseOverride ?? pacing.phase.id;
  const effectivePhaseRef = useRef<InterviewPhaseId>(effectivePhaseId);
  effectivePhaseRef.current = effectivePhaseId;

  const remainingMinutesRef = useRef<number>(durationMinutes);
  remainingMinutesRef.current = pacing.remainingMs / 60_000;

  const clearPipelineTimers = useCallback(() => {
    if (draftDebounceRef.current) {
      clearTimeout(draftDebounceRef.current);
      draftDebounceRef.current = null;
    }
    if (finalizeTimerRef.current) {
      clearTimeout(finalizeTimerRef.current);
      finalizeTimerRef.current = null;
    }
  }, []);

  const stopSpeakingQuestion = useCallback(() => {
    if (ttsCooldownTimerRef.current) {
      clearTimeout(ttsCooldownTimerRef.current);
      ttsCooldownTimerRef.current = null;
    }
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
    ttsActiveRef.current = false;
    setSpeakingQuestion(false);
  }, []);

  const speakQuestionText = useCallback(
    (text: string) => {
      if (
        typeof window === "undefined" ||
        !("speechSynthesis" in window) ||
        !text.trim()
      ) {
        return;
      }
      stopSpeakingQuestion();
      const utterance = new SpeechSynthesisUtterance(text);
      utterance.lang = inputLanguage || "en-US";
      utterance.rate = 1.02;
      ttsActiveRef.current = true;
      setSpeakingQuestion(true);

      const releaseLock = () => {
        setSpeakingQuestion(false);
        ttsCooldownTimerRef.current = setTimeout(() => {
          ttsActiveRef.current = false;
        }, 450);
      };
      utterance.onend = releaseLock;
      utterance.onerror = releaseLock;
      window.speechSynthesis.speak(utterance);
    },
    [inputLanguage, stopSpeakingQuestion]
  );

  const stopListening = useCallback(async () => {
    clearPipelineTimers();
    aiAbortRef.current?.abort();
    pendingUtteranceRef.current = null;
    stageADraftedRef.current = false;
    lastDraftInputRef.current = "";
    activeDraftInputRef.current = "";

    setListening(false);
    setPaused(false);
    setPartialText("");
    setLiveBufferText("");
    setSttStatus("disconnected");

    if (audioCaptureRef.current) {
      await audioCaptureRef.current.stop();
      audioCaptureRef.current = null;
    }
    if (speechClientRef.current) {
      await speechClientRef.current.stop();
      speechClientRef.current = null;
    }
    if (audioBarRef.current) {
      audioBarRef.current.style.width = "0%";
    }
  }, [clearPipelineTimers]);

  useEffect(() => {
    return () => {
      stopSpeakingQuestion();
      void stopListening();
    };
  }, [stopListening, stopSpeakingQuestion]);

  // Session elapsed clock
  useEffect(() => {
    if (!listening) return;
    const started = Date.now() - elapsedMs;
    const id = setInterval(() => {
      setElapsedMs(Date.now() - started);
    }, 1000);
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [listening]);

  // Instant auto-scroll on partial transcript updates, smooth on finalized turns
  useEffect(() => {
    transcriptEndRef.current?.scrollIntoView({
      behavior: partialText || liveBufferText ? "auto" : "smooth",
    });
  }, [turns, partialText, liveBufferText]);

  useEffect(() => {
    const applyBootstrap = (boot: {
      profiles: AIProfile[];
      configurations: APIConfigurationPublic[];
      settings: {
        default_stt_provider?: STTProviderId | null;
        default_input_language?: string;
      };
    }) => {
      const list = boot.profiles ?? [];
      setProfiles(list);
      setApiConfigs(boot.configurations ?? []);
      if (boot.settings?.default_stt_provider) {
        setSttProvider(boot.settings.default_stt_provider);
      }
      if (boot.settings?.default_input_language) {
        setInputLanguage(boot.settings.default_input_language);
      }
      const urlId =
        typeof window !== "undefined"
          ? new URLSearchParams(window.location.search).get("profileId")
          : null;
      const chosen =
        (urlId && list.find((p) => p.id === urlId)?.id) || list[0]?.id || "";
      setSelectedProfileId((prev) => prev || chosen);
      if (!chosen) setLoading(false);
    };

    const cached = getCachedBootstrapSnapshot();
    if (cached) applyBootstrap(cached);

    const loadProfiles = async () => {
      try {
        const boot = await fetchBootstrapData();
        applyBootstrap(boot);
      } catch (err) {
        if (!cached) {
          setError(
            err instanceof Error ? err.message : "Failed to load profiles."
          );
          setLoading(false);
        }
      }
    };
    void loadProfiles();
  }, []);

  // Auto-populate Organization from selected profile when untouched
  useEffect(() => {
    if (companyEditedManually) return;
    const activeProf = profiles.find((p) => p.id === selectedProfileId);
    if (activeProf?.organization_name) {
      setTargetCompany(activeProf.organization_name);
    }
  }, [companyEditedManually, profiles, selectedProfileId]);

  const handleModeSwitch = (nextMode: InterviewSessionMode) => {
    setInterviewMode(nextMode);
    setRoleApplied("");
    setAutoSpeakQuestion(nextMode === "practice_candidate");
    setEnglishLevel(nextMode === "host_interviewer" ? "easy" : "natural");
  };

  const openSession = useCallback(
    async (sessionId: string) => {
      clearPipelineTimers();
      aiAbortRef.current?.abort();
      stopSpeakingQuestion();
      pendingUtteranceRef.current = null;
      stageADraftedRef.current = false;
      setPartialText("");
      setLiveBufferText("");
      setPreviewQuestion("");
      setStreamingFinalQuestion("");
      setReactionStatus("followup");
      setLatestSignalNote("");
      setManualPhaseOverride(null);
      setScorecard(null);
      setStreamPhase("idle");

      const res = await fetch(`/api/mock/sessions/${sessionId}`);
      const data = (await res.json()) as {
        session?: MockSession;
        turns?: MockTurn[];
        error?: string;
      };
      if (res.ok && data.session) {
        setActiveSession(data.session);
        setTurns(data.turns ?? []);
        const parsed = parseInterviewerBrief(data.session.scenario_notes || "");
        setAutoSpeakQuestion(parsed.interviewMode === "practice_candidate");
        setEnglishLevel(parsed.englishLevel);
        setAllowHinglish(parsed.allowHinglish);
      }
    },
    [clearPipelineTimers, stopSpeakingQuestion]
  );

  const loadSessions = useCallback(async () => {
    if (!selectedProfileId) return;
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(
        `/api/mock/sessions?profileId=${selectedProfileId}`
      );
      const data = (await res.json()) as {
        sessions?: MockSession[];
        error?: string;
      };
      if (!res.ok) throw new Error(data.error || "Failed to load sessions.");
      const list = data.sessions ?? [];
      setSessions(list);
      if (list[0]) {
        await openSession(list[0].id);
      } else {
        setActiveSession(null);
        setTurns([]);
      }
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to load interview sessions."
      );
    } finally {
      setLoading(false);
    }
  }, [openSession, selectedProfileId]);

  useEffect(() => {
    void loadSessions();
  }, [loadSessions]);

  // Low-latency SSE stream for next question (Stage A preview -> Stage B finalize)
  const triggerNextQuestionStream = useCallback(
    async (
      utterance: string,
      opts: {
        stage: "instant_draft" | "finalize";
        isPartial: boolean;
        mode?: "next_question" | "regenerate" | "easy_english";
        overrideEnglishLevel?: EnglishLevelId;
      }
    ) => {
      const session = activeSessionRef.current;
      const clean = utterance.trim();
      if (!session || !clean) return;

      aiAbortRef.current?.abort();
      const controller = new AbortController();
      aiAbortRef.current = controller;

      activeDraftInputRef.current = clean;
      lastDraftInputRef.current = clean;
      const isInstantStage = opts.stage === "instant_draft";

      if (isInstantStage) {
        setStreamPhase("drafting_preview");
      } else {
        setStreamPhase("streaming_next");
        setStreamingFinalQuestion("");
        if (opts.mode !== "easy_english") {
          setLatestSignalNote("");
        }
      }

      const currentPartnerTurns = turnsRef.current.filter(
        (t) => t.speaker === "partner"
      );
      const currentQ =
        currentPartnerTurns[currentPartnerTurns.length - 1]?.content || "";
      const previousQs = currentPartnerTurns.slice(-6).map((t) => t.content);
      const recentExchanges = turnsRef.current.slice(-6).map((t) => ({
        speaker: t.speaker,
        content: t.content,
      }));

      let accumulated = "";

      try {
        await consumeSSEStream(
          `/api/mock/sessions/${session.id}/stream`,
          {
            utterance: clean,
            stage: opts.stage,
            isPartial: opts.isPartial,
            currentQuestion: currentQ,
            previousQuestions: previousQs,
            recentExchanges,
            mode: opts.mode ?? "next_question",
            englishLevel: opts.overrideEnglishLevel ?? englishLevel,
            phaseId: effectivePhaseRef.current,
            remainingMinutes: remainingMinutesRef.current,
            allowHinglish,
          },
          {
            onEvent: (eventName, payload) => {
              const data = payload as {
                text?: string;
                aiTtftMs?: number;
                endToEndMs?: number;
                nextQuestion?: string;
                reactionStatus?: AnswerReactionStatus;
                assessmentNote?: string;
                userTurn?: MockTurn | null;
                partnerTurn?: MockTurn | null;
                error?: string;
              };

              if (eventName === "telemetry" && data.aiTtftMs !== undefined) {
                setStreamTtftMs(data.aiTtftMs);
              } else if (eventName === "delta" && data.text) {
                accumulated += data.text;
                const parsed = parseLiveInterviewerOutput(accumulated);
                if (isInstantStage) {
                  setPreviewQuestion(parsed.spokenResponse);
                } else {
                  setStreamingFinalQuestion(parsed.spokenResponse);
                  if (parsed.assessmentNote) {
                    setLatestSignalNote(parsed.assessmentNote);
                  }
                }
              } else if (eventName === "done") {
                if (data.aiTtftMs !== undefined) {
                  setStreamTtftMs(data.aiTtftMs);
                }
                if (data.endToEndMs !== undefined) {
                  setStreamTotalMs(data.endToEndMs);
                }

                if (isInstantStage) {
                  setStreamPhase("preview_ready");
                } else {
                  const parsed = parseLiveInterviewerOutput(accumulated);
                  const finalQ =
                    data.nextQuestion?.trim() || parsed.spokenResponse;
                  const finalNote =
                    data.assessmentNote?.trim() || parsed.assessmentNote;
                  const finalReaction =
                    data.reactionStatus || parsed.reactionStatus;

                  setReactionStatus(finalReaction);
                  if (finalNote) {
                    setLatestSignalNote(finalNote);
                  }

                  setTurns((prev) => {
                    const next = [...prev];
                    if (data.userTurn) next.push(data.userTurn);
                    if (data.partnerTurn) next.push(data.partnerTurn);
                    return next;
                  });

                  setPreviewQuestion("");
                  setStreamingFinalQuestion("");
                  setLiveBufferText("");
                  setPartialText("");
                  setStreamPhase("ready");

                  if (autoSpeakRef.current && finalQ) {
                    speakQuestionText(finalQ);
                  }
                }
              } else if (eventName === "error" && data.error) {
                setError(data.error);
                setStreamPhase("idle");
              }
            },
            onError: (err) => {
              setError(err.message);
              setStreamPhase("idle");
            },
          },
          controller.signal
        );
      } catch (err) {
        if (!controller.signal.aborted) {
          setError(
            err instanceof Error
              ? err.message
              : "Failed to generate live follow-up question."
          );
          setStreamPhase("idle");
        }
      }
    },
    [allowHinglish, englishLevel, speakQuestionText]
  );

  // Real-time live speech handler with fast low-latency triggers & pause stitching
  const handleTranscriptEvent = useCallback(
    (event: TranscriptEvent) => {
      if (event.type === "error") {
        setError(event.error || "Live speech recognition error.");
        return;
      }
      if (pausedRef.current || ttsActiveRef.current) {
        return;
      }

      if (event.type === "partial") {
        const cleanPartial = event.text.trim();
        if (!cleanPartial) return;

        if (finalizeTimerRef.current) {
          clearTimeout(finalizeTimerRef.current);
          finalizeTimerRef.current = null;
        }

        const effectiveAnswer =
          pendingUtteranceRef.current &&
          Date.now() - pendingUtteranceRef.current.finalizedAtMs <= 2000
            ? mergeStitchedUtterance(
                pendingUtteranceRef.current.text,
                cleanPartial
              )
            : cleanPartial;

        setPartialText(cleanPartial);

        const decision = evaluateSemanticCheckpoint({
          text: effectiveAnswer,
          isFinal: false,
          confidence: event.confidence,
          stageADraftedForUtterance: stageADraftedRef.current,
          lastDraftInput: lastDraftInputRef.current,
        });

        if (decision.shouldTrigger) {
          if (decision.stage === "stage_a_instant_draft") {
            stageADraftedRef.current = true;
            if (draftDebounceRef.current) clearTimeout(draftDebounceRef.current);
            // Ultra-snappy 80ms debounce so live preview begins immediately
            draftDebounceRef.current = setTimeout(() => {
              void triggerNextQuestionStream(effectiveAnswer, {
                stage: "instant_draft",
                isPartial: true,
              });
            }, 80);
          } else if (
            decision.stage === "stage_b_refine" &&
            hasMaterialTopicShift(activeDraftInputRef.current, effectiveAnswer)
          ) {
            if (draftDebounceRef.current) clearTimeout(draftDebounceRef.current);
            draftDebounceRef.current = setTimeout(() => {
              void triggerNextQuestionStream(effectiveAnswer, {
                stage: "instant_draft",
                isPartial: true,
              });
            }, 110);
          }
        }
        return;
      }

      if (event.type === "final") {
        const clean = event.text.trim();
        if (!clean) return;

        setPartialText("");
        if (draftDebounceRef.current) {
          clearTimeout(draftDebounceRef.current);
          draftDebounceRef.current = null;
        }
        if (finalizeTimerRef.current) {
          clearTimeout(finalizeTimerRef.current);
          finalizeTimerRef.current = null;
        }

        const nowMs = Date.now();
        const prev = pendingUtteranceRef.current;
        const canStitch =
          prev !== null &&
          shouldStitchWithPreviousUtterance({
            previousText: prev.text,
            nextText: clean,
            gapMs: nowMs - prev.finalizedAtMs,
            sameSpeaker: true,
          });

        const combinedAnswer = canStitch
          ? mergeStitchedUtterance(prev.text, clean)
          : clean;

        pendingUtteranceRef.current = {
          text: combinedAnswer,
          finalizedAtMs: nowMs,
        };
        setLiveBufferText(combinedAnswer);

        const holdMs = computeInterviewerHoldMs(combinedAnswer, {
          turboMode: turboHoldRef.current,
          speechFinal: event.speechFinal,
        });
        const skipStageABeforeFastFinalize =
          turboHoldRef.current && holdMs <= 160;

        if (
          !stageADraftedRef.current &&
          !skipStageABeforeFastFinalize &&
          combinedAnswer.split(/\s+/).length >= 4
        ) {
          stageADraftedRef.current = true;
          void triggerNextQuestionStream(combinedAnswer, {
            stage: "instant_draft",
            isPartial: true,
          });
        }

        finalizeTimerRef.current = setTimeout(() => {
          finalizeTimerRef.current = null;
          const payload = pendingUtteranceRef.current?.text || combinedAnswer;
          pendingUtteranceRef.current = null;
          stageADraftedRef.current = false;

          void triggerNextQuestionStream(payload, {
            stage: "finalize",
            isPartial: false,
          });
        }, holdMs);
      }
    },
    [triggerNextQuestionStream]
  );

  const startListening = useCallback(async () => {
    if (listeningRef.current) return;
    setError(null);
    clearPipelineTimers();
    stopSpeakingQuestion();
    setElapsedMs(0);

    try {
      let client: SpeechRecognitionClient;
      if (sttProvider === "browser_speech") {
        client = new BrowserSpeechRecognitionClient(inputLanguage, {
          onEvent: handleTranscriptEvent,
          onStatusChange: setSttStatus,
        });
      } else if (
        sttProvider === "openai_whisper" ||
        sttProvider === "groq_whisper"
      ) {
        client = new WhisperChunkedSpeechClient(
          inputLanguage,
          {
            onEvent: handleTranscriptEvent,
            onStatusChange: setSttStatus,
          },
          sttProvider
        );
      } else {
        if (!isSupabaseConfigured()) {
          throw new Error("Supabase login session required for WebSocket STT.");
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
            onStatusChange: setSttStatus,
          }
        );
      }

      await client.start();
      speechClientRef.current = client;

      if (client.pushAudio) {
        const capture = new LiveAudioCapture();
        await capture.start("microphone", undefined, {
          onLevel: (lvl) => {
            if (!pausedRef.current && audioBarRef.current) {
              audioBarRef.current.style.width = `${Math.min(100, Math.round(lvl * 100))}%`;
            }
          },
          onPcmChunk: (pcm16) => {
            if (
              !pausedRef.current &&
              !ttsActiveRef.current &&
              speechClientRef.current?.pushAudio
            ) {
              speechClientRef.current.pushAudio(pcm16);
            }
          },
          onError: (msg) => setError(msg),
        });
        audioCaptureRef.current = capture;
      }

      setPaused(false);
      setListening(true);
    } catch (err) {
      await stopListening();
      setError(
        err instanceof Error
          ? err.message
          : "Could not start live microphone listening."
      );
    }
  }, [
    clearPipelineTimers,
    handleTranscriptEvent,
    inputLanguage,
    stopListening,
    stopSpeakingQuestion,
    sttProvider,
  ]);

  const startMockSession = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedProfileId) return;

    const resolvedRole =
      roleApplied.trim() || focusTopics.trim() || "Candidate Role";

    setStarting(true);
    setError(null);
    setScorecard(null);
    setManualPhaseOverride(null);
    await stopListening();

    try {
      const res = await fetch("/api/mock/sessions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          profileId: selectedProfileId,
          interviewMode,
          candidateName:
            interviewMode === "host_interviewer" ? candidateName.trim() : "",
          counterpartRole: resolvedRole,
          targetCompany: targetCompany.trim(),
          roleDescription: roleDescription.trim(),
          personalFocus:
            interviewMode === "host_interviewer" ? personalFocus.trim() : "",
          focusTopics: focusTopics.trim(),
          interviewStyle,
          englishLevel,
          durationMinutes,
          allowHinglish,
          scenarioNotes: scenarioNotes.trim(),
        }),
      });
      const data = (await res.json()) as {
        session?: MockSession;
        turns?: MockTurn[];
        error?: string;
      };
      if (!res.ok || !data.session) {
        setError(data.error || "Failed to start live interview session.");
        return;
      }

      const createdTurns = data.turns ?? [];
      setSessions((prev) => [data.session!, ...prev]);
      setActiveSession(data.session);
      activeSessionRef.current = data.session;
      setTurns(createdTurns);
      turnsRef.current = createdTurns;
      setPreviewQuestion("");
      setStreamingFinalQuestion("");
      setReactionStatus("followup");
      setLatestSignalNote("");
      setStreamPhase("ready");

      const shouldAutoSpeak = interviewMode === "practice_candidate";
      setAutoSpeakQuestion(shouldAutoSpeak);
      const firstQuestion = createdTurns[0]?.content;
      if (shouldAutoSpeak && firstQuestion) {
        speakQuestionText(firstQuestion);
      }

      await startListening();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Network error starting interview."
      );
    } finally {
      setStarting(false);
    }
  };

  const handleManualSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const textToSend = manualAnswer.trim() || liveBufferText.trim();
    if (!textToSend || !activeSession) return;
    setManualAnswer("");
    clearPipelineTimers();
    pendingUtteranceRef.current = null;
    stageADraftedRef.current = false;
    await triggerNextQuestionStream(textToSend, {
      stage: "finalize",
      isPartial: false,
    });
  };

  const handleSkipQuestion = async () => {
    if (!activeSession || skipping) return;
    setSkipping(true);
    setError(null);
    stopSpeakingQuestion();

    try {
      const res = await fetch(`/api/mock/sessions/${activeSession.id}/respond`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: "skip" }),
      });
      const data = (await res.json()) as {
        partnerTurn?: MockTurn;
        error?: string;
      };
      if (!res.ok || !data.partnerTurn) {
        setError(data.error || "Failed to generate another question.");
        return;
      }
      setTurns((prev) => [...prev, data.partnerTurn!]);
      setPreviewQuestion("");
      setStreamingFinalQuestion("");
      setStreamPhase("ready");
      if (autoSpeakRef.current && data.partnerTurn.content) {
        speakQuestionText(data.partnerTurn.content);
      }
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Network error fetching new question."
      );
    } finally {
      setSkipping(false);
    }
  };

  const handleGenerateScorecard = async () => {
    if (!activeSession || evaluating) return;
    setEvaluating(true);
    setError(null);
    await stopListening();

    try {
      const res = await fetch(
        `/api/mock/sessions/${activeSession.id}/evaluate`,
        { method: "POST" }
      );
      const data = (await res.json()) as {
        scorecard?: CandidateScorecard;
        error?: string;
      };
      if (!res.ok || !data.scorecard) {
        setError(data.error || "Failed to generate final candidate rating.");
        return;
      }
      setScorecard(data.scorecard);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Network error generating scorecard."
      );
    } finally {
      setEvaluating(false);
    }
  };

  const handleCopyQuestion = async () => {
    const q = streamingFinalQuestion || questionTurn?.content || "";
    if (!q) return;
    await navigator.clipboard.writeText(q);
    setCopied(true);
    setTimeout(() => setCopied(false), 1600);
  };

  const deleteSession = async (id: string) => {
    const res = await fetch(`/api/mock/sessions/${id}`, { method: "DELETE" });
    if (res.ok) {
      const remaining = sessions.filter((s) => s.id !== id);
      setSessions(remaining);
      if (activeSession?.id === id) {
        await stopListening();
        if (remaining[0]) {
          await openSession(remaining[0].id);
        } else {
          setActiveSession(null);
          setTurns([]);
        }
      }
    }
  };

  const currentSttCatalog = STT_PROVIDER_CATALOG.find(
    (s) => s.id === sttProvider
  );
  const hasPaidStt = apiConfigs.some(
    (c) =>
      c.is_active &&
      (c.category === "stt" ||
        (c.category === "ai" &&
          (c.provider === "openai" ||
            (c.provider === "openai_compatible" &&
              (c.base_url?.includes("groq.com") ?? false)))))
  );
  const quickChips =
    interviewMode === "host_interviewer" ? QUICK_ROLE_CHIPS : PRACTICE_ROLE_CHIPS;

  const displayedMainQuestion =
    streamingFinalQuestion || questionTurn?.content || "";

  return (
    <div className="space-y-4">
      <PageHeader
        title="AI Live Interviewer Copilot"
        description="Structured, timed real-company interviews: adaptive role questions, team-conflict checks, Candidate Q&A, Easy English + Hinglish, and final candidate ratings."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={selectedProfileId}
              onChange={(e) => setSelectedProfileId(e.target.value)}
              className="input-field w-48 text-xs"
            >
              {profiles.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>

            {activeSession && (
              <button
                type="button"
                disabled={evaluating || candidateTurnsCount === 0}
                onClick={() => void handleGenerateScorecard()}
                className="btn-secondary h-8 px-3 text-xs"
                title="End interview and generate final candidate score & hiring verdict"
              >
                {evaluating ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={1.5} />
                ) : (
                  <Award className="h-3.5 w-3.5 text-[var(--positive)]" strokeWidth={1.5} />
                )}
                Finish &amp; rate
              </button>
            )}

            {listening && (
              <span className="inline-flex h-8 items-center gap-2 rounded-lg border border-border-strong bg-surface-2 px-3 font-mono text-xs tabular-nums text-[var(--text-primary)]">
                <span className="status-dot bg-[var(--accent)]" aria-hidden="true" />
                {paused ? "Muted" : "Live"} · {formatDurationMs(elapsedMs)}
              </span>
            )}
          </div>
        }
      />

      {error && <ErrorBanner message={error} />}

      {!selectedProfileId && !loading ? (
        <EmptyState
          icon={Mic}
          title="No AI profile available"
          description="Create an AI profile first so the Interviewer Copilot knows your organization context."
          action={
            <Link href="/profiles?new=1" className="btn-primary">
              Create profile
            </Link>
          }
        />
      ) : loading ? (
        <LoadingState label="Preparing Live Interviewer" />
      ) : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
          {/* Left Panel: Detailed Role Setup, Pacing, & Sessions */}
          <div className="space-y-4 lg:col-span-4">
            <form onSubmit={startMockSession} className="card p-4 space-y-3">
              <div className="grid grid-cols-2 gap-1 rounded-xl border border-border-subtle bg-surface-0 p-1 text-xs">
                <button
                  type="button"
                  onClick={() => handleModeSwitch("host_interviewer")}
                  className={`rounded-lg py-1.5 font-medium transition-colors duration-150 ${
                    interviewMode === "host_interviewer"
                      ? "bg-surface-3 text-[var(--text-primary)]"
                      : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  Interview candidate
                </button>
                <button
                  type="button"
                  onClick={() => handleModeSwitch("practice_candidate")}
                  className={`rounded-lg py-1.5 font-medium transition-colors duration-150 ${
                    interviewMode === "practice_candidate"
                      ? "bg-surface-3 text-[var(--text-primary)]"
                      : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  Practice yourself
                </button>
              </div>

              {interviewMode === "host_interviewer" && (
                <div>
                  <label className="mb-1 block text-xs text-[var(--text-secondary)]">
                    Candidate name (optional)
                  </label>
                  <input
                    type="text"
                    value={candidateName}
                    onChange={(e) => setCandidateName(e.target.value)}
                    placeholder="Blank starts with Tell me about yourself"
                    className="input-field text-xs"
                  />
                </div>
              )}

              <div>
                <label className="mb-1 block text-xs text-[var(--text-secondary)]">
                  {interviewMode === "host_interviewer"
                    ? "Role candidate applied for"
                    : "Interviewer role"}
                </label>
                <input
                  type="text"
                  required
                  value={roleApplied}
                  onChange={(e) => setRoleApplied(e.target.value)}
                  placeholder="e.g., Technical Head, Marketing Lead, Backend Dev"
                  className="input-field text-xs"
                />
                <div className="mt-1.5 flex flex-wrap gap-1">
                  {quickChips.map((chip) => (
                    <button
                      key={chip}
                      type="button"
                      onClick={() => setRoleApplied(chip)}
                      className={`rounded-md border px-2 py-0.5 text-[11px] transition-colors duration-150 ${
                        roleApplied.toLowerCase() === chip.toLowerCase()
                          ? "border-[var(--accent)] bg-[var(--accent-muted)] text-[var(--accent-text)]"
                          : "border-border-subtle bg-surface-3 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                      }`}
                    >
                      {chip}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="mb-1 block text-xs text-[var(--text-secondary)]">
                  Role description &amp; expectations
                </label>
                <textarea
                  rows={2}
                  value={roleDescription}
                  onChange={(e) => setRoleDescription(e.target.value)}
                  placeholder="Skills, responsibilities, tools, or expectations"
                  className="input-field text-xs"
                />
              </div>

              {interviewMode === "host_interviewer" && (
                <div>
                  <label className="mb-1 block text-xs text-[var(--text-secondary)]">
                    Personal &amp; mindset topics
                  </label>
                  <textarea
                    rows={2}
                    value={personalFocus}
                    onChange={(e) => setPersonalFocus(e.target.value)}
                    placeholder="e.g., College/year, work habits, weekly hours"
                    className="input-field text-xs"
                  />
                </div>
              )}

              <div>
                <label className="mb-1 block text-xs text-[var(--text-secondary)]">
                  Topics &amp; skills to ask about
                </label>
                <input
                  type="text"
                  value={focusTopics}
                  onChange={(e) => setFocusTopics(e.target.value)}
                  placeholder="e.g., Architecture, debugging, campaign ROI, conflict"
                  className="input-field text-xs"
                />
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="mb-1 block text-xs text-[var(--text-secondary)]">
                    {interviewMode === "host_interviewer"
                      ? "Your organization"
                      : "Target company"}
                  </label>
                  <input
                    type="text"
                    value={targetCompany}
                    onChange={(e) => {
                      setCompanyEditedManually(true);
                      setTargetCompany(e.target.value);
                    }}
                    placeholder="e.g., Ergons Community"
                    className="input-field text-xs"
                  />
                </div>

                <div>
                  <label className="mb-1 block text-xs text-[var(--text-secondary)]">
                    Interview time
                  </label>
                  <select
                    value={durationMinutes}
                    onChange={(e) => setDurationMinutes(Number(e.target.value))}
                    className="input-field text-xs"
                  >
                    {DURATION_OPTIONS.map((m) => (
                      <option key={m} value={m}>
                        {m} minutes
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="mb-1 block text-xs text-[var(--text-secondary)]">
                    English level
                  </label>
                  <select
                    value={englishLevel}
                    onChange={(e) =>
                      setEnglishLevel(e.target.value as EnglishLevelId)
                    }
                    className="input-field text-xs"
                  >
                    {ENGLISH_LEVEL_OPTIONS.map((opt) => (
                      <option key={opt.id} value={opt.id}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="mb-1 block text-xs text-[var(--text-secondary)]">
                    Interview style
                  </label>
                  <select
                    value={interviewStyle}
                    onChange={(e) =>
                      setInterviewStyle(e.target.value as InterviewStyleId)
                    }
                    className="input-field text-xs"
                  >
                    {INTERVIEW_STYLE_OPTIONS.map((opt) => (
                      <option key={opt.id} value={opt.id}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="mb-1 block text-xs text-[var(--text-secondary)]">
                    Speech engine
                  </label>
                  <select
                    disabled={listening}
                    value={sttProvider}
                    onChange={(e) =>
                      setSttProvider(e.target.value as STTProviderId)
                    }
                    className="input-field text-xs"
                  >
                    {STT_PROVIDER_CATALOG.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.id === "browser_speech" || hasPaidStt
                          ? s.name
                          : `${s.name} (API Key)`}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="mb-1 block text-xs text-[var(--text-secondary)]">
                    Input language
                  </label>
                  <select
                    disabled={listening}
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
              </div>

              <label className="flex cursor-pointer items-center justify-between rounded-lg border border-border-subtle bg-surface-3 px-3 py-2 text-xs">
                <span className="text-[var(--text-secondary)]">
                  Mixed Hindi + English (Hinglish) if candidate uses Hindi
                </span>
                <input
                  type="checkbox"
                  checked={allowHinglish}
                  onChange={(e) => setAllowHinglish(e.target.checked)}
                  className="h-4 w-4"
                />
              </label>

              <div>
                <label className="mb-1 block text-xs text-[var(--text-secondary)]">
                  Additional brief instructions
                </label>
                <textarea
                  rows={2}
                  value={scenarioNotes}
                  onChange={(e) => setScenarioNotes(e.target.value)}
                  placeholder="Must-check points or key areas not to miss"
                  className="input-field text-xs"
                />
              </div>

              <button
                type="submit"
                disabled={starting || (!roleApplied.trim() && !focusTopics.trim())}
                className="btn-primary w-full"
              >
                {starting ? (
                  <Loader2 className="h-4 w-4 animate-spin" strokeWidth={1.5} />
                ) : (
                  <Play className="h-4 w-4" strokeWidth={1.5} />
                )}
                {starting
                  ? "Starting live interview"
                  : "Start live interview + mic"}
              </button>
            </form>

            <div className="card p-4 space-y-2.5">
              <h3 className="text-xs font-medium text-[var(--text-secondary)]">
                Interview sessions ({sessions.length})
              </h3>
              {sessions.length === 0 ? (
                <p className="py-2 text-xs text-[var(--text-muted)]">
                  No interview sessions yet.
                </p>
              ) : (
                <div className="max-h-40 space-y-1.5 overflow-y-auto">
                  {sessions.map((s) => {
                    const meta = parseInterviewerBrief(s.scenario_notes || "");
                    return (
                      <div
                        key={s.id}
                        className={`flex items-center justify-between gap-2 rounded-lg px-3 py-2 text-xs transition-colors duration-150 ${
                          activeSession?.id === s.id
                            ? "bg-surface-3 font-medium text-[var(--text-primary)]"
                            : "bg-surface-0 text-[var(--text-secondary)] hover:bg-surface-3"
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => openSession(s.id)}
                          className="min-w-0 flex-1 text-left"
                        >
                          <p className="truncate font-medium">
                            {meta.candidateName
                              ? `${meta.candidateName} · ${s.counterpart_role}`
                              : s.counterpart_role}
                          </p>
                          <p className="font-mono text-[11px] tabular-nums text-[var(--text-muted)]">
                            {meta.durationMinutes}m ·{" "}
                            {formatRelativeDate(s.updated_at)}
                          </p>
                        </button>
                        <button
                          type="button"
                          onClick={() => deleteSession(s.id)}
                          className="p-1 text-[var(--negative)] hover:opacity-80"
                          aria-label="Delete interview session"
                        >
                          <Trash2 className="h-3.5 w-3.5" strokeWidth={1.5} />
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          {/* Right Workspace: Pacing Timeline + Live Split Panels + Final Scorecard */}
          <div className="space-y-4 lg:col-span-8">
            {!activeSession ? (
              <EmptyState
                icon={Mic}
                title="Start a structured live interview"
                description="Enter the role applied for, expectations, personal topics, and duration. The session paces through intro, role skills, behavioral checks, and candidate Q&A."
              />
            ) : (
              <>
                {/* Automated Phase Pacing & Timer Bar */}
                <div className="card p-3 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="flex items-center gap-2 font-mono tabular-nums font-medium text-[var(--text-primary)]">
                      <Clock className="h-3.5 w-3.5 text-[var(--text-muted)]" strokeWidth={1.5} />
                      <span>
                        {formatDurationMs(elapsedMs)} elapsed ·{" "}
                        {Math.ceil(pacing.remainingMs / 60_000)}m left (of{" "}
                        {activeBrief.durationMinutes || durationMinutes}m)
                      </span>
                    </div>
                    <span className="text-xs text-[var(--text-muted)]">
                      Select a stage to jump
                    </span>
                  </div>

                  <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
                    {INTERVIEW_PHASES.map((phase) => {
                      const isCurrent = effectivePhaseId === phase.id;
                      return (
                        <button
                          key={phase.id}
                          type="button"
                          onClick={() => setManualPhaseOverride(phase.id)}
                          className={`rounded-lg border px-2.5 py-1.5 text-left text-xs font-medium transition-colors duration-150 ${
                            isCurrent
                              ? "border-[var(--accent)] bg-[var(--accent-muted)] text-[var(--accent-text)]"
                              : "border-border-subtle bg-surface-3 text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                          }`}
                        >
                          {phase.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Final Candidate Scorecard */}
                {scorecard && (
                  <div className="card border-[var(--positive-border)] p-5 space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <Award className="h-4 w-4 text-[var(--positive)]" strokeWidth={1.5} />
                        <h3 className="text-base font-medium">
                          Final candidate evaluation ·{" "}
                          {activeBrief.candidateName ||
                            activeSession.counterpart_role}
                        </h3>
                      </div>
                      <div className="flex items-center gap-2">
                        <span className="rounded-md bg-[var(--positive-muted)] px-2.5 py-1 text-xs font-medium text-[var(--positive)]">
                          {scorecard.recommendation}
                        </span>
                        <span className="rounded-md bg-[var(--accent-muted)] px-2.5 py-1 font-mono text-sm font-medium tabular-nums text-[var(--accent-text)]">
                          {scorecard.overall_score}/10
                        </span>
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                      {[
                        ["Intro & fit", scorecard.categories.intro_motivation],
                        ["Role skills", scorecard.categories.role_skills],
                        [
                          "HR & conflict",
                          scorecard.categories.behavioral_conflict,
                        ],
                        ["Communication", scorecard.categories.communication],
                      ].map(([label, val]) => (
                        <div
                          key={String(label)}
                          className="rounded-lg bg-surface-3 p-2.5 text-center"
                        >
                          <p className="text-xs text-[var(--text-muted)]">
                            {label}
                          </p>
                          <p className="mt-1 font-mono text-sm font-medium tabular-nums">
                            {val}/10
                          </p>
                        </div>
                      ))}
                    </div>

                    <p className="text-xs leading-relaxed text-[var(--text-secondary)]">
                      {scorecard.summary}
                    </p>

                    <div className="grid grid-cols-1 gap-3 text-xs md:grid-cols-2">
                      <div className="rounded-lg bg-surface-3 p-3 space-y-1">
                        <p className="font-medium text-[var(--positive)]">
                          Key strengths
                        </p>
                        <ul className="list-disc pl-4 space-y-1 text-[var(--text-secondary)]">
                          {scorecard.strengths.map((s, i) => (
                            <li key={i}>{s}</li>
                          ))}
                        </ul>
                      </div>
                      <div className="rounded-lg bg-surface-3 p-3 space-y-1">
                        <p className="font-medium text-[var(--warning)]">
                          Gaps / areas to verify
                        </p>
                        <ul className="list-disc pl-4 space-y-1 text-[var(--text-secondary)]">
                          {scorecard.concerns.map((c, i) => (
                            <li key={i}>{c}</li>
                          ))}
                        </ul>
                      </div>
                    </div>
                  </div>
                )}

                <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
                  {/* Panel A: Continuous Live Transcript & Mic Controls */}
                  <div className="card flex min-h-[360px] flex-col overflow-hidden xl:col-span-6 xl:h-[calc(100dvh-14.5rem)]">
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-subtle px-4 py-3">
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="inline-flex items-center gap-1 rounded-md bg-surface-3 px-2 py-0.5 text-xs font-medium text-[var(--text-secondary)]">
                            <UserCheck className="h-3.5 w-3.5" strokeWidth={1.5} />
                            {activeIsHostMode
                              ? "Host interviewer"
                              : "Practice mode"}
                          </span>
                          <span className="text-xs font-medium">
                            Live transcript
                          </span>
                        </div>
                        <p className="mt-0.5 text-xs text-[var(--text-muted)]">
                          {activeBrief.candidateName
                            ? `${activeBrief.candidateName} · `
                            : ""}
                          {activeSession.counterpart_role}
                          {activeBrief.targetCompany
                            ? ` (${activeBrief.targetCompany})`
                            : ""}
                        </p>
                      </div>

                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => setTurboHoldMode((v) => !v)}
                          className={`inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition-colors duration-150 ${
                            turboHoldMode
                              ? "border-[var(--positive-border)] bg-[var(--positive-muted)] text-[var(--positive)]"
                              : "border-border-subtle bg-surface-2 text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                          }`}
                          title="Respond within 100-150ms when speech ends instead of waiting 450-1100ms"
                        >
                          <Zap className="h-3.5 w-3.5" strokeWidth={1.5} />
                          {turboHoldMode ? "Turbo: 120ms" : "Turbo: Off"}
                        </button>
                        {!listening ? (
                          <button
                            type="button"
                            onClick={() => void startListening()}
                            className="btn-primary h-8 px-3 text-xs"
                          >
                            <Mic className="h-3.5 w-3.5" strokeWidth={1.5} />
                            Start mic
                          </button>
                        ) : (
                          <>
                            <button
                              type="button"
                              onClick={() => setPaused((p) => !p)}
                              className="btn-secondary h-8 px-2.5 text-xs"
                            >
                              {paused ? (
                                <Play className="h-3.5 w-3.5 text-[var(--positive)]" strokeWidth={1.5} />
                              ) : (
                                <Pause className="h-3.5 w-3.5 text-[var(--warning)]" strokeWidth={1.5} />
                              )}
                              {paused ? "Resume" : "Mute"}
                            </button>
                            <button
                              type="button"
                              onClick={() => void stopListening()}
                              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[var(--negative-border)] bg-[var(--negative-muted)] px-2.5 text-xs font-medium text-[var(--negative)] hover:bg-surface-3 transition-colors duration-150"
                            >
                              <Square className="h-3.5 w-3.5" strokeWidth={1.5} />
                              Stop
                            </button>
                          </>
                        )}
                      </div>
                    </div>

                    <div className="border-b border-border-subtle bg-surface-0 px-4 py-2 space-y-1.5">
                      <div className="flex items-center justify-between text-xs text-[var(--text-muted)]">
                        <span>
                          {listening
                            ? paused
                              ? "Mic muted while you ask"
                              : sttStatus === "connecting"
                                ? "Connecting microphone"
                                : "Listening live to conversation"
                            : "Microphone off"}
                        </span>
                        <span className="font-mono text-[11px]">
                          {sttStatus}
                        </span>
                      </div>
                      {sttProvider !== "browser_speech" && (
                        <div className="h-1.5 w-full overflow-hidden rounded-full bg-surface-3">
                          <div
                            ref={audioBarRef}
                            className="h-full rounded-full bg-[var(--accent)] transition-[width] duration-75"
                            style={{ width: "0%" }}
                          />
                        </div>
                      )}
                    </div>

                    <div className="min-h-0 flex-1 space-y-2.5 overflow-y-auto p-4">
                      {turns.map((turn) => (
                        <div
                          key={turn.id}
                          className={`rounded-lg p-3 text-xs leading-relaxed ${
                            turn.speaker === "partner"
                              ? "border border-border-subtle bg-surface-3"
                              : "border border-border-strong bg-surface-0"
                          }`}
                        >
                          <p className="mb-1 text-xs font-medium text-[var(--text-muted)]">
                            {turn.speaker === "partner"
                              ? activeIsHostMode
                                ? "Question asked"
                                : activeSession.counterpart_role
                              : activeIsHostMode
                                ? activeBrief.candidateName || "Candidate"
                                : "Your answer"}
                          </p>
                          <p className="whitespace-pre-wrap text-[var(--text-primary)]">
                            {turn.content}
                          </p>
                          {turn.speaker === "user" &&
                            turn.feedback?.explanation && (
                              <p className="mt-2 border-t border-border-subtle pt-1.5 text-xs text-[var(--positive)]">
                                Signal: {turn.feedback.explanation}
                              </p>
                            )}
                        </div>
                      ))}

                      {liveBufferText && (
                        <div className="rounded-lg border border-border-strong bg-surface-3 p-3 text-xs">
                          <p className="mb-1 text-xs font-medium text-[var(--accent-text)]">
                            Confirmed speech
                          </p>
                          <p className="text-[var(--text-primary)]">
                            {liveBufferText}
                          </p>
                        </div>
                      )}

                      {partialText && (
                        <div className="rounded-lg border border-dashed border-border-strong bg-surface-3 p-3 text-xs text-[var(--text-secondary)]">
                          <span className="mr-1.5 font-medium text-[var(--accent-text)]">
                            Live:
                          </span>
                          {partialText}
                        </div>
                      )}
                      <div ref={transcriptEndRef} />
                    </div>

                    <form
                      onSubmit={handleManualSubmit}
                      className="flex items-center gap-2 border-t border-border-subtle bg-surface-0 p-2.5"
                    >
                      <input
                        type="text"
                        value={manualAnswer}
                        onChange={(e) => setManualAnswer(e.target.value)}
                        placeholder={
                          activeIsHostMode
                            ? "Type candidate answer or question"
                            : "Type your answer"
                        }
                        className="input-field h-9 text-xs"
                      />
                      <button
                        type="submit"
                        disabled={!manualAnswer.trim() && !liveBufferText.trim()}
                        className="btn-secondary h-9 shrink-0 px-3 text-xs"
                        title="Send now"
                        aria-label="Send answer"
                      >
                        <Send className="h-3.5 w-3.5" strokeWidth={1.5} />
                      </button>
                    </form>
                  </div>

                  {/* Panel B: Real-Time Streaming Reaction + Next Question Copilot */}
                  <div className="card flex min-h-[360px] flex-col overflow-hidden border-border-strong xl:col-span-6 xl:h-[calc(100dvh-14.5rem)]">
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-subtle px-4 py-3">
                      <div className="flex items-center gap-2">
                        <span
                          className={`status-dot ${
                            streamPhase === "streaming_next" || streamPhase === "drafting_preview"
                              ? "bg-[var(--accent)]"
                              : "bg-[var(--positive)]"
                          }`}
                          aria-hidden="true"
                        />
                        <span className="text-xs font-medium tabular-nums">
                          {activeIsHostMode
                            ? `Ask candidate · Question #${questionNumber || 1}`
                            : `Question #${questionNumber || 1}`}
                        </span>
                        {streamTtftMs !== null && (
                          <span
                            className="rounded-md bg-surface-3 px-2 py-0.5 font-mono text-[11px] tabular-nums text-[var(--text-muted)]"
                            title="First AI token latency / Total turn time"
                          >
                            {streamTtftMs}ms
                            {streamTotalMs ? ` / ${streamTotalMs}ms` : ""}
                          </span>
                        )}
                      </div>

                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => setAutoSpeakQuestion((v) => !v)}
                          className={`rounded-md border px-2 py-1 text-xs font-medium transition-colors duration-150 ${
                            autoSpeakQuestion
                              ? "border-[var(--accent)] bg-[var(--accent-muted)] text-[var(--accent-text)]"
                              : "border-border-subtle bg-surface-3 text-[var(--text-secondary)]"
                          }`}
                        >
                          {autoSpeakQuestion ? "Auto-speak: On" : "Auto-speak: Off"}
                        </button>

                        <button
                          type="button"
                          disabled={!displayedMainQuestion}
                          onClick={() =>
                            speakingQuestion
                              ? stopSpeakingQuestion()
                              : speakQuestionText(displayedMainQuestion)
                          }
                          className="btn-secondary h-7 px-2 text-xs"
                          title="Speak aloud"
                          aria-label={speakingQuestion ? "Stop speaking" : "Speak question aloud"}
                        >
                          {speakingQuestion ? (
                            <VolumeX className="h-3.5 w-3.5 text-[var(--negative)]" strokeWidth={1.5} />
                          ) : (
                            <Volume2 className="h-3.5 w-3.5 text-[var(--text-secondary)]" strokeWidth={1.5} />
                          )}
                        </button>
                      </div>
                    </div>

                    <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-5">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                        <span className="inline-flex items-center gap-1.5 rounded-md bg-surface-3 px-2.5 py-1 text-xs font-medium text-[var(--text-secondary)]">
                          {streamPhase === "drafting_preview" ||
                          streamPhase === "streaming_next" ? (
                            <>
                              <Loader2 className="h-3.5 w-3.5 animate-spin text-[var(--accent-text)]" strokeWidth={1.5} />
                              {streamPhase === "drafting_preview"
                                ? "Previewing follow-up"
                                : "Streaming next question"}
                            </>
                          ) : streamPhase === "preview_ready" ? (
                            <>
                              <span className="status-dot bg-[var(--warning)]" aria-hidden="true" />
                              Draft follow-up ready below
                            </>
                          ) : (
                            <>
                              <Check className="h-3.5 w-3.5 text-[var(--positive)]" strokeWidth={1.5} />
                              Ready
                            </>
                          )}
                        </span>

                        {activeBrief.targetCompany && (
                          <span className="inline-flex items-center gap-1.5 text-xs text-[var(--text-muted)]">
                            <Building2 className="h-3.5 w-3.5" strokeWidth={1.5} />
                            {activeBrief.targetCompany}
                          </span>
                        )}
                      </div>

                      <div className="rounded-lg border border-border-strong bg-surface-3 p-4 space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <p className="text-xs font-medium text-[var(--accent-text)]">
                            {activeIsHostMode
                              ? "Reaction and question to ask"
                              : "Current question"}
                          </p>
                          {turns.some((t) => t.speaker === "user") && (
                            <span
                              className={`rounded-md px-2 py-0.5 text-xs font-medium ${
                                reactionStatus === "candidate_question"
                                  ? "bg-[var(--info-muted)] text-[var(--info)]"
                                  : reactionStatus === "appreciated"
                                    ? "bg-[var(--positive-muted)] text-[var(--positive)]"
                                    : reactionStatus === "corrected"
                                      ? "bg-[var(--warning-muted)] text-[var(--warning)]"
                                      : "bg-[var(--accent-muted)] text-[var(--accent-text)]"
                              }`}
                            >
                              {reactionStatus === "candidate_question"
                                ? "Answering candidate question"
                                : reactionStatus === "appreciated"
                                  ? "Good answer"
                                  : reactionStatus === "corrected"
                                    ? "Clarified"
                                    : "Follow-up probe"}
                            </span>
                          )}
                        </div>

                        <p className="text-base sm:text-lg font-medium leading-relaxed text-[var(--text-primary)]">
                          {displayedMainQuestion ||
                            "Waiting for question stream..."}
                        </p>

                        <div className="flex flex-wrap items-center gap-2 pt-1">
                          <button
                            type="button"
                            disabled={!displayedMainQuestion}
                            onClick={handleCopyQuestion}
                            className="btn-secondary h-8 px-2.5 text-xs"
                          >
                            {copied ? (
                              <Check className="h-3.5 w-3.5 text-[var(--positive)]" strokeWidth={1.5} />
                            ) : (
                              <Copy className="h-3.5 w-3.5" strokeWidth={1.5} />
                            )}
                            {copied ? "Copied" : "Copy"}
                          </button>

                          <button
                            type="button"
                            disabled={
                              !displayedMainQuestion ||
                              streamPhase === "streaming_next"
                            }
                            onClick={() => {
                              const lastUserAnswer =
                                [...turns]
                                  .reverse()
                                  .find((t) => t.speaker === "user")?.content ||
                                displayedMainQuestion;
                              setEnglishLevel("easy");
                              void triggerNextQuestionStream(lastUserAnswer, {
                                stage: "finalize",
                                isPartial: false,
                                mode: "easy_english",
                                overrideEnglishLevel: "easy",
                              });
                            }}
                            className={`btn-secondary h-8 px-2.5 text-xs ${
                              englishLevel === "easy"
                                ? "border-[var(--positive-border)] text-[var(--positive)]"
                                : ""
                            }`}
                          >
                            <Languages className="h-3.5 w-3.5 text-[var(--positive)]" strokeWidth={1.5} />
                            Easy English
                          </button>

                          <button
                            type="button"
                            disabled={skipping || streamPhase === "streaming_next"}
                            onClick={() => void handleSkipQuestion()}
                            className="btn-secondary h-8 px-2.5 text-xs"
                          >
                            {skipping ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={1.5} />
                            ) : (
                              <SkipForward className="h-3.5 w-3.5" strokeWidth={1.5} />
                            )}
                            Different question
                          </button>

                          {liveBufferText && (
                            <button
                              type="button"
                              onClick={() => {
                                const payload = liveBufferText;
                                clearPipelineTimers();
                                pendingUtteranceRef.current = null;
                                stageADraftedRef.current = false;
                                void triggerNextQuestionStream(payload, {
                                  stage: "finalize",
                                  isPartial: false,
                                });
                              }}
                              className="btn-primary h-8 px-2.5 text-xs"
                            >
                              <RefreshCw className="h-3.5 w-3.5" strokeWidth={1.5} />
                              Generate next now
                            </button>
                          )}
                        </div>
                      </div>

                      {previewQuestion && (
                        <div className="rounded-lg border border-[var(--warning-border)] bg-[var(--warning-muted)] p-3.5 space-y-1.5">
                          <p className="text-xs font-medium text-[var(--warning)]">
                            Follow-up preview
                          </p>
                          <p className="text-sm leading-relaxed text-[var(--text-primary)]">
                            {previewQuestion}
                          </p>
                        </div>
                      )}

                      {latestSignalNote && (
                        <div className="rounded-lg border border-[var(--positive-border)] bg-[var(--positive-muted)] p-3.5 space-y-1">
                          <p className="text-xs font-medium text-[var(--positive)]">
                            Candidate signal
                          </p>
                          <p className="text-xs leading-relaxed text-[var(--text-secondary)]">
                            {latestSignalNote}
                          </p>
                        </div>
                      )}

                      {(activeBrief.roleDescription ||
                        activeBrief.personalFocus ||
                        activeBrief.focusTopics) && (
                        <div className="rounded-lg border border-border-subtle bg-surface-3 p-3 text-xs space-y-1 text-[var(--text-secondary)]">
                          {activeBrief.roleDescription && (
                            <p>
                              <strong className="font-medium text-[var(--text-primary)]">
                                Role scope:
                              </strong>{" "}
                              {activeBrief.roleDescription}
                            </p>
                          )}
                          {activeBrief.personalFocus && (
                            <p>
                              <strong className="font-medium text-[var(--text-primary)]">
                                Personal &amp; mindset:
                              </strong>{" "}
                              {activeBrief.personalFocus}
                            </p>
                          )}
                          {activeBrief.focusTopics && (
                            <p>
                              <strong className="font-medium text-[var(--text-primary)]">
                                Topics:
                              </strong>{" "}
                              {activeBrief.focusTopics}
                            </p>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
