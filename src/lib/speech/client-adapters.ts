import { encodeWavFromPcm16 } from "@/lib/audio/capture";
import type { STTProviderId, TranscriptEvent } from "@/types/domain";

export interface SpeechClientCallbacks {
  onEvent: (event: TranscriptEvent) => void;
  onStatusChange: (status: "connecting" | "connected" | "reconnecting" | "disconnected") => void;
}

export interface SpeechRecognitionClient {
  start(): Promise<void>;
  pushAudio?(pcm16: ArrayBuffer): void;
  stop(): Promise<void>;
}

export class WebSocketSpeechClient implements SpeechRecognitionClient {
  private ws: WebSocket | null = null;
  private stopped = false;
  private reconnectAttempts = 0;

  constructor(
    private readonly wsUrl: string,
    private readonly accessToken: string,
    private readonly provider: Extract<STTProviderId, "deepgram" | "openai_realtime">,
    private readonly language: string,
    private readonly callbacks: SpeechClientCallbacks
  ) {}

  async start(): Promise<void> {
    this.stopped = false;
    await this.connect();
  }

  private connect(): Promise<void> {
    return new Promise((resolve, reject) => {
      this.callbacks.onStatusChange(
        this.reconnectAttempts > 0 ? "reconnecting" : "connecting"
      );

      let settled = false;
      const ws = new WebSocket(this.wsUrl);
      ws.binaryType = "arraybuffer";
      this.ws = ws;

      ws.onopen = () => {
        ws.send(
          JSON.stringify({
            type: "init",
            accessToken: this.accessToken,
            provider: this.provider,
            language: this.language,
          })
        );
      };

      ws.onmessage = (msgEvent) => {
        try {
          const evt = JSON.parse(String(msgEvent.data)) as TranscriptEvent;
          if (evt.type === "status" && evt.status === "connected") {
            this.reconnectAttempts = 0;
            this.callbacks.onStatusChange("connected");
            if (!settled) {
              settled = true;
              resolve();
            }
          } else if (evt.type === "error") {
            this.callbacks.onEvent(evt);
            if (!settled) {
              settled = true;
              reject(new Error(evt.error || "WebSocket speech stream error."));
            }
          } else {
            this.callbacks.onEvent(evt);
          }
        } catch {
          // Ignore invalid JSON frames
        }
      };

      ws.onerror = () => {
        const errMsg =
          "Could not reach the WebSocket speech relay. Ensure the WS server is running or switch to Browser Web Speech / Whisper Chunked.";
        if (!settled) {
          settled = true;
          reject(new Error(errMsg));
        } else {
          this.callbacks.onEvent({ type: "error", text: "", error: errMsg });
        }
      };

      ws.onclose = () => {
        if (this.stopped) {
          this.callbacks.onStatusChange("disconnected");
          return;
        }
        if (this.reconnectAttempts < 3) {
          this.reconnectAttempts++;
          const delay = Math.min(4000, 600 * Math.pow(2, this.reconnectAttempts));
          this.callbacks.onStatusChange("reconnecting");
          setTimeout(() => {
            if (!this.stopped) {
              this.connect().catch(() => {});
            }
          }, delay);
        } else {
          this.callbacks.onStatusChange("disconnected");
          this.callbacks.onEvent({
            type: "error",
            text: "",
            error: "Live speech WebSocket disconnected after multiple retries.",
          });
        }
      };
    });
  }

  pushAudio(pcm16: ArrayBuffer) {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(pcm16);
    }
  }

  async stop(): Promise<void> {
    this.stopped = true;
    if (this.ws) {
      this.ws.close();
      this.ws = null;
    }
    this.callbacks.onStatusChange("disconnected");
  }
}

export class WhisperChunkedSpeechClient implements SpeechRecognitionClient {
  private chunks: Int16Array[] = [];
  private timer: ReturnType<typeof setInterval> | null = null;
  private inFlight = false;
  private stopped = false;
  private startedAt = Date.now();

  constructor(
    private readonly language: string,
    private readonly callbacks: SpeechClientCallbacks,
    private readonly provider: "openai_whisper" | "groq_whisper" = "openai_whisper"
  ) {}

  async start(): Promise<void> {
    this.stopped = false;
    this.startedAt = Date.now();
    this.callbacks.onStatusChange("connected");
    const intervalMs = this.provider === "groq_whisper" ? 1000 : 1400;
    this.timer = setInterval(() => {
      void this.flush();
    }, intervalMs);
  }

  pushAudio(pcm16: ArrayBuffer) {
    if (this.stopped) return;
    this.chunks.push(new Int16Array(pcm16));
  }

  private async flush() {
    if (this.inFlight || this.chunks.length === 0 || this.stopped) return;
    const batch = this.chunks.splice(0, this.chunks.length);
    // Check basic energy threshold so we don't send pure silence to Whisper
    let energySum = 0;
    let totalSamples = 0;
    for (const arr of batch) {
      for (let i = 0; i < arr.length; i += 8) {
        energySum += Math.abs(arr[i]);
        totalSamples++;
      }
    }
    const avgAmp = totalSamples > 0 ? energySum / totalSamples : 0;
    if (avgAmp < 120) return;

    this.inFlight = true;
    const sentAt = Date.now();
    try {
      const wavBlob = encodeWavFromPcm16(batch, 16000);
      const formData = new FormData();
      formData.append("audio", wavBlob, "chunk.wav");
      formData.append("language", this.language.split("-")[0] || "en");
      formData.append("provider", this.provider);

      const res = await fetch("/api/stt/transcribe", {
        method: "POST",
        body: formData,
      });
      const data = (await res.json()) as { text?: string; error?: string };
      if (!res.ok) {
        this.callbacks.onEvent({
          type: "error",
          text: "",
          error: data.error || "Whisper transcription request failed.",
        });
        return;
      }

      const text = data.text?.trim();
      if (text) {
        this.callbacks.onEvent({
          type: "final",
          text,
          speaker: "Speaker",
          startedMs: Date.now() - this.startedAt,
          sttLatencyMs: Date.now() - sentAt,
        });
      }
    } catch (err) {
      this.callbacks.onEvent({
        type: "error",
        text: "",
        error: err instanceof Error ? err.message : "Network error during transcription.",
      });
    } finally {
      this.inFlight = false;
    }
  }

  async stop(): Promise<void> {
    this.stopped = true;
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    this.chunks = [];
    this.callbacks.onStatusChange("disconnected");
  }
}

interface BrowserSpeechRecognitionInstance {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onstart: (() => void) | null;
  onresult: ((ev: SpeechRecognitionResultEvent) => void) | null;
  onerror: ((ev: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort?: () => void;
}

interface SpeechRecognitionResultEvent {
  resultIndex: number;
  results: ArrayLike<{
    isFinal: boolean;
    0: { transcript: string; confidence: number };
  }>;
}

export class BrowserSpeechRecognitionClient implements SpeechRecognitionClient {
  private recognition: BrowserSpeechRecognitionInstance | null = null;
  private speechRecCtor: (new () => BrowserSpeechRecognitionInstance) | null = null;
  private activeLanguage: string;
  private stopped = false;
  private startedAt = Date.now();
  private restartTimer: ReturnType<typeof setTimeout> | null = null;
  private onlineHandler: (() => void) | null = null;
  private consecutiveTransientErrors = 0;

  constructor(
    private readonly language: string,
    private readonly callbacks: SpeechClientCallbacks
  ) {
    this.activeLanguage = language || "en-US";
  }

  private detachCurrentRecognition() {
    if (!this.recognition) return;
    const old = this.recognition;
    this.recognition = null;
    old.onstart = null;
    old.onresult = null;
    old.onerror = null;
    old.onend = null;
    try {
      if (old.abort) {
        old.abort();
      } else {
        old.stop();
      }
    } catch {
      // Ignore cleanup errors on stale instance
    }
  }

  private scheduleRestart(delayMs: number) {
    if (this.stopped) return;
    if (this.restartTimer) {
      clearTimeout(this.restartTimer);
    }
    this.restartTimer = setTimeout(() => {
      this.restartTimer = null;
      if (this.stopped || !this.speechRecCtor) return;
      this.spawnRecognition(false);
    }, delayMs);
  }

  private spawnRecognition(isInitialStart: boolean) {
    if (!this.speechRecCtor || this.stopped) return;
    this.detachCurrentRecognition();

    const rec = new this.speechRecCtor();
    rec.continuous = true;
    rec.interimResults = true;
    rec.lang = this.activeLanguage;

    rec.onstart = () => {
      this.consecutiveTransientErrors = 0;
      this.callbacks.onStatusChange("connected");
    };

    rec.onresult = (event) => {
      this.consecutiveTransientErrors = 0;
      this.callbacks.onStatusChange("connected");
      let interim = "";
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const result = event.results[i];
        const transcript = result[0]?.transcript ?? "";
        const confidence = result[0]?.confidence;

        if (result.isFinal) {
          const clean = transcript.trim();
          if (clean) {
            this.callbacks.onEvent({
              type: "final",
              text: clean,
              speaker: "Speaker",
              confidence,
              startedMs: Date.now() - this.startedAt,
              sttLatencyMs: 90,
            });
          }
        } else {
          interim += transcript;
        }
      }

      if (interim.trim()) {
        this.callbacks.onEvent({
          type: "partial",
          text: interim.trim(),
          speaker: "Speaker",
          startedMs: Date.now() - this.startedAt,
        });
      }
    };

    rec.onerror = (event) => {
      if (this.stopped) return;
      const errCode = event.error;

      if (errCode === "no-speech") {
        // Silence between sentences is completely normal
        this.callbacks.onStatusChange("connected");
        return;
      }

      if (errCode === "language-not-supported" && this.activeLanguage !== "en-US") {
        // Automatically fall back to universal en-US without interrupting session
        this.activeLanguage = "en-US";
        this.callbacks.onStatusChange("reconnecting");
        this.scheduleRestart(40);
        return;
      }

      if (errCode === "not-allowed" || errCode === "service-not-allowed") {
        this.stopped = true;
        this.detachCurrentRecognition();
        this.callbacks.onStatusChange("disconnected");
        this.callbacks.onEvent({
          type: "error",
          text: "",
          error: "Microphone permission or speech service was denied by the browser.",
        });
        return;
      }

      // Recover seamlessly from Chrome Web Speech transient drops ("network", "aborted", "audio-capture", etc.)
      this.consecutiveTransientErrors += 1;
      if (this.consecutiveTransientErrors <= 10) {
        this.callbacks.onStatusChange("reconnecting");
        const delayMs =
          errCode === "aborted"
            ? 60
            : Math.min(900, 140 * this.consecutiveTransientErrors);
        this.scheduleRestart(delayMs);
        return;
      }

      // Even after repeated transient failures, notify gently while keeping recovery ready on network restore
      this.callbacks.onStatusChange("reconnecting");
      this.callbacks.onEvent({
        type: "error",
        text: "",
        error:
          errCode === "audio-capture"
            ? "Microphone audio paused briefly — check that no other call app locked the mic."
            : `Live speech reconnecting (${errCode}) — keep speaking or check internet.`,
      });
      this.scheduleRestart(1200);
    };

    rec.onend = () => {
      if (this.stopped) {
        this.callbacks.onStatusChange("disconnected");
        return;
      }
      // Fresh instance restart avoids Chrome InvalidStateError after long streams
      if (!this.restartTimer) {
        this.scheduleRestart(75);
      }
    };

    this.recognition = rec;
    try {
      rec.start();
      if (isInitialStart) {
        this.callbacks.onStatusChange("connected");
      }
    } catch {
      this.consecutiveTransientErrors += 1;
      if (this.consecutiveTransientErrors <= 8) {
        this.callbacks.onStatusChange("reconnecting");
        this.scheduleRestart(180);
      } else {
        this.callbacks.onStatusChange("disconnected");
        this.callbacks.onEvent({
          type: "error",
          text: "",
          error: "Browser speech recognition paused. Click Stop and Start mic again.",
        });
      }
    }
  }

  async start(): Promise<void> {
    const win = window as unknown as {
      SpeechRecognition?: new () => BrowserSpeechRecognitionInstance;
      webkitSpeechRecognition?: new () => BrowserSpeechRecognitionInstance;
    };
    const SpeechRec = win.SpeechRecognition || win.webkitSpeechRecognition;
    if (!SpeechRec) {
      throw new Error(
        "Browser Web Speech API is not supported in this browser. Please use Chrome/Edge or configure Deepgram / OpenAI STT in API Settings."
      );
    }

    this.stopped = false;
    this.startedAt = Date.now();
    this.consecutiveTransientErrors = 0;
    this.activeLanguage = this.language || "en-US";
    this.speechRecCtor = SpeechRec;
    this.callbacks.onStatusChange("connecting");

    if (typeof window !== "undefined" && !this.onlineHandler) {
      this.onlineHandler = () => {
        if (!this.stopped) {
          this.consecutiveTransientErrors = 0;
          this.callbacks.onStatusChange("reconnecting");
          this.scheduleRestart(50);
        }
      };
      window.addEventListener("online", this.onlineHandler);
    }

    this.spawnRecognition(true);
  }

  async stop(): Promise<void> {
    this.stopped = true;
    if (this.restartTimer) {
      clearTimeout(this.restartTimer);
      this.restartTimer = null;
    }
    if (typeof window !== "undefined" && this.onlineHandler) {
      window.removeEventListener("online", this.onlineHandler);
      this.onlineHandler = null;
    }
    this.detachCurrentRecognition();
    this.callbacks.onStatusChange("disconnected");
  }
}
