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
  onresult: ((ev: SpeechRecognitionResultEvent) => void) | null;
  onerror: ((ev: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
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
  private stopped = false;
  private startedAt = Date.now();
  private restartTimer: ReturnType<typeof setTimeout> | null = null;
  private consecutiveAborts = 0;
  private consecutiveRestartFailures = 0;

  constructor(
    private readonly language: string,
    private readonly callbacks: SpeechClientCallbacks
  ) {}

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
    this.consecutiveAborts = 0;
    this.consecutiveRestartFailures = 0;
    this.callbacks.onStatusChange("connecting");

    const rec = new SpeechRec();
    rec.continuous = true;
    rec.interimResults = true;
    rec.lang = this.language || "en-US";

    rec.onresult = (event) => {
      this.consecutiveAborts = 0;
      this.consecutiveRestartFailures = 0;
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
              sttLatencyMs: 120,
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
      if (event.error === "no-speech") {
        return;
      }
      if (event.error === "aborted") {
        this.consecutiveAborts++;
        if (this.consecutiveAborts >= 3) {
          this.stopped = true;
          this.callbacks.onStatusChange("disconnected");
          this.callbacks.onEvent({
            type: "error",
            text: "",
            error:
              "Browser speech recognition was repeatedly aborted (mic may be in use by another app or unsupported on this device). Try switching to OpenAI Whisper or Deepgram in Settings.",
          });
        }
        return;
      }
      if (
        event.error === "not-allowed" ||
        event.error === "service-not-allowed" ||
        event.error === "audio-capture"
      ) {
        this.stopped = true;
        this.callbacks.onStatusChange("disconnected");
        this.callbacks.onEvent({
          type: "error",
          text: "",
          error:
            event.error === "audio-capture"
              ? "No microphone audio could be captured for browser speech recognition."
              : "Microphone permission or speech service was denied by the browser.",
        });
        return;
      }
      this.callbacks.onEvent({
        type: "error",
        text: "",
        error: `Speech recognition error: ${event.error}`,
      });
    };

    rec.onend = () => {
      if (this.stopped) {
        this.callbacks.onStatusChange("disconnected");
        return;
      }
      if (this.restartTimer) {
        clearTimeout(this.restartTimer);
      }
      this.restartTimer = setTimeout(() => {
        this.restartTimer = null;
        if (this.stopped || !this.recognition) return;
        try {
          this.recognition.start();
          this.consecutiveRestartFailures = 0;
        } catch {
          this.consecutiveRestartFailures++;
          if (this.consecutiveRestartFailures >= 3) {
            this.stopped = true;
            this.callbacks.onStatusChange("disconnected");
            this.callbacks.onEvent({
              type: "error",
              text: "",
              error:
                "Browser speech recognition stopped unexpectedly and could not restart. Click Stop and Start again, or switch STT provider.",
            });
          }
        }
      }, 150);
    };

    this.recognition = rec;
    rec.start();
    this.callbacks.onStatusChange("connected");
  }

  async stop(): Promise<void> {
    this.stopped = true;
    if (this.restartTimer) {
      clearTimeout(this.restartTimer);
      this.restartTimer = null;
    }
    if (this.recognition) {
      try {
        this.recognition.stop();
      } catch {
        // Ignore stop errors
      }
      this.recognition = null;
    }
    this.callbacks.onStatusChange("disconnected");
  }
}
