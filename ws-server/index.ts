import fs from "fs";
import path from "path";
import http from "http";
import { createClient } from "@supabase/supabase-js";
import WebSocket, { WebSocketServer } from "ws";
import { decryptSecret } from "../src/lib/crypto/encryption";

function loadLocalEnvFiles() {
  for (const fileName of [".env.local", ".env"]) {
    const filePath = path.resolve(process.cwd(), fileName);
    if (!fs.existsSync(filePath)) continue;
    const lines = fs.readFileSync(filePath, "utf8").split(/\r?\n/);
    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line || line.startsWith("#")) continue;
      const eqIdx = line.indexOf("=");
      if (eqIdx <= 0) continue;
      const key = line.slice(0, eqIdx).trim();
      let val = line.slice(eqIdx + 1).trim();
      if (
        (val.startsWith('"') && val.endsWith('"')) ||
        (val.startsWith("'") && val.endsWith("'"))
      ) {
        val = val.slice(1, -1);
      }
      if (process.env[key] === undefined) {
        process.env[key] = val;
      }
    }
  }
}

loadLocalEnvFiles();

const PORT = Number(process.env.WS_PORT || 3001);
const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim() || "";
const SUPABASE_ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim() || "";
const ALLOWED_ORIGINS = (process.env.WS_ALLOWED_ORIGINS || "http://localhost:3000")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);

interface InitMessage {
  type: "init";
  accessToken: string;
  provider: "deepgram" | "openai_realtime";
  language: string;
}

function sendJson(ws: WebSocket, payload: Record<string, unknown>) {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

async function resolveUserSTTKey(
  accessToken: string,
  provider: "deepgram" | "openai_realtime"
): Promise<{ userId: string; apiKey: string }> {
  if (!SUPABASE_URL || !SUPABASE_ANON_KEY) {
    throw new Error("Supabase is not configured on the WebSocket relay server.");
  }

  const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    global: {
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    },
  });

  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser(accessToken);

  if (authError || !user) {
    throw new Error("Invalid or expired session token.");
  }

  const { data: sttRow } = await supabase
    .from("api_configurations")
    .select("encrypted_api_key")
    .eq("user_id", user.id)
    .eq("category", "stt")
    .eq("provider", provider)
    .maybeSingle();

  if (sttRow?.encrypted_api_key) {
    return { userId: user.id, apiKey: decryptSecret(sttRow.encrypted_api_key) };
  }

  if (provider === "openai_realtime") {
    const { data: openaiAi } = await supabase
      .from("api_configurations")
      .select("encrypted_api_key")
      .eq("user_id", user.id)
      .eq("category", "ai")
      .eq("provider", "openai")
      .maybeSingle();

    if (openaiAi?.encrypted_api_key) {
      return { userId: user.id, apiKey: decryptSecret(openaiAi.encrypted_api_key) };
    }
  }

  const envFallback =
    provider === "deepgram"
      ? process.env.DEEPGRAM_API_KEY?.trim()
      : process.env.OPENAI_API_KEY?.trim();

  if (envFallback) {
    return { userId: user.id, apiKey: envFallback };
  }

  throw new Error(
    `No API key found for ${provider}. Configure your key in API Settings.`
  );
}

const server = http.createServer((req, res) => {
  if (req.url === "/health") {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ ok: true, service: "stt-ws-relay" }));
    return;
  }
  res.writeHead(404);
  res.end();
});

const wss = new WebSocketServer({ server, maxPayload: 256 * 1024 });

wss.on("connection", (clientWs, req) => {
  const origin = req.headers.origin;
  if (
    origin &&
    ALLOWED_ORIGINS.length > 0 &&
    !ALLOWED_ORIGINS.includes("*") &&
    !ALLOWED_ORIGINS.includes(origin)
  ) {
    sendJson(clientWs, { type: "error", error: "Origin not allowed." });
    clientWs.close(1008, "Origin not allowed");
    return;
  }

  let upstreamWs: WebSocket | null = null;
  let initialized = false;
  let activeProvider: "deepgram" | "openai_realtime" | null = null;
  let lastAudioReceivedAt = 0;
  const sessionStartMs = Date.now();

  const initTimeout = setTimeout(() => {
    if (!initialized && clientWs.readyState === WebSocket.OPEN) {
      sendJson(clientWs, { type: "error", error: "Authentication handshake timed out." });
      clientWs.close(1008, "Handshake timeout");
    }
  }, 10_000);

  const heartbeat = setInterval(() => {
    if (clientWs.readyState === WebSocket.OPEN) {
      clientWs.ping();
    }
  }, 25000);

  const cleanupUpstream = () => {
    clearTimeout(initTimeout);
    if (upstreamWs) {
      try {
        if (
          activeProvider === "deepgram" &&
          upstreamWs.readyState === WebSocket.OPEN
        ) {
          upstreamWs.send(JSON.stringify({ type: "CloseStream" }));
        }
        upstreamWs.close();
      } catch {
        // Ignore close errors
      }
      upstreamWs = null;
    }
  };

  clientWs.on("message", async (data, isBinary) => {
    if (!initialized && !isBinary) {
      try {
        const msg = JSON.parse(data.toString()) as InitMessage;
        if (msg.type !== "init" || !msg.accessToken || !msg.provider) {
          sendJson(clientWs, { type: "error", error: "Invalid init handshake." });
          clientWs.close(1008);
          return;
        }

        const { apiKey } = await resolveUserSTTKey(msg.accessToken, msg.provider);
        activeProvider = msg.provider;

        if (msg.provider === "deepgram") {
          const lang = encodeURIComponent(msg.language || "en-US");
          const dgUrl =
            `wss://api.deepgram.com/v1/listen?model=nova-2&encoding=linear16&sample_rate=16000&channels=1&interim_results=true&punctuate=true&smart_format=true&diarize=true&endpointing=500&language=${lang}`;

          upstreamWs = new WebSocket(dgUrl, {
            headers: { Authorization: `Token ${apiKey}` },
          });

          upstreamWs.on("open", () => {
            clearTimeout(initTimeout);
            initialized = true;
            sendJson(clientWs, {
              type: "status",
              status: "connected",
              text: "Deepgram streaming connected",
            });
          });

          upstreamWs.on("message", (raw) => {
            try {
              const payload = JSON.parse(raw.toString()) as {
                is_final?: boolean;
                speech_final?: boolean;
                channel?: {
                  alternatives?: Array<{
                    transcript?: string;
                    confidence?: number;
                    words?: Array<{ speaker?: number }>;
                  }>;
                };
              };

              const alt = payload.channel?.alternatives?.[0];
              const transcript = alt?.transcript?.trim() ?? "";
              if (!transcript) return;

              const speakerIdx = alt?.words?.[0]?.speaker;
              const speaker =
                speakerIdx !== undefined ? `Speaker ${speakerIdx + 1}` : "Speaker";

              sendJson(clientWs, {
                type: payload.is_final ? "final" : "partial",
                text: transcript,
                speaker,
                confidence: alt?.confidence,
                speechFinal: Boolean(payload.speech_final),
                startedMs: Date.now() - sessionStartMs,
                sttLatencyMs: lastAudioReceivedAt
                  ? Date.now() - lastAudioReceivedAt
                  : undefined,
              });
            } catch {
              // Ignore non-JSON keepalives
            }
          });

          upstreamWs.on("error", (err) => {
            sendJson(clientWs, {
              type: "error",
              error: `Deepgram stream error: ${err.message}`,
            });
          });

          upstreamWs.on("close", (code) => {
            sendJson(clientWs, {
              type: "status",
              status: "disconnected",
              text: `Deepgram stream closed (${code})`,
            });
          });
        } else if (msg.provider === "openai_realtime") {
          const oaUrl = "wss://api.openai.com/v1/realtime?intent=transcription";
          upstreamWs = new WebSocket(oaUrl, {
            headers: {
              Authorization: `Bearer ${apiKey}`,
              "OpenAI-Beta": "realtime=v1",
            },
          });

          let partialBuffer = "";

          upstreamWs.on("open", () => {
            upstreamWs?.send(
              JSON.stringify({
                type: "transcription_session.update",
                session: {
                  input_audio_format: "pcm16",
                  input_audio_transcription: {
                    model: "gpt-4o-mini-transcribe",
                    language: (msg.language || "en").split("-")[0],
                  },
                  turn_detection: {
                    type: "server_vad",
                    threshold: 0.5,
                    prefix_padding_ms: 200,
                    silence_duration_ms: 500,
                  },
                },
              })
            );
            clearTimeout(initTimeout);
            initialized = true;
            sendJson(clientWs, {
              type: "status",
              status: "connected",
              text: "OpenAI Realtime transcription connected",
            });
          });

          upstreamWs.on("message", (raw) => {
            try {
              const event = JSON.parse(raw.toString()) as {
                type?: string;
                delta?: string;
                transcript?: string;
                error?: { message?: string };
              };

              if (
                event.type === "conversation.item.input_audio_transcription.delta" &&
                event.delta
              ) {
                partialBuffer += event.delta;
                sendJson(clientWs, {
                  type: "partial",
                  text: partialBuffer.trim(),
                  speaker: "Speaker",
                  startedMs: Date.now() - sessionStartMs,
                  sttLatencyMs: lastAudioReceivedAt
                    ? Date.now() - lastAudioReceivedAt
                    : undefined,
                });
              } else if (
                event.type ===
                "conversation.item.input_audio_transcription.completed"
              ) {
                const finalTxt = (event.transcript || partialBuffer).trim();
                partialBuffer = "";
                if (finalTxt) {
                  sendJson(clientWs, {
                    type: "final",
                    text: finalTxt,
                    speaker: "Speaker",
                    startedMs: Date.now() - sessionStartMs,
                    sttLatencyMs: lastAudioReceivedAt
                      ? Date.now() - lastAudioReceivedAt
                      : undefined,
                  });
                }
              } else if (event.type === "error") {
                sendJson(clientWs, {
                  type: "error",
                  error: event.error?.message || "OpenAI Realtime error",
                });
              }
            } catch {
              // Ignore malformed upstream message
            }
          });

          upstreamWs.on("error", (err) => {
            sendJson(clientWs, {
              type: "error",
              error: `OpenAI Realtime error: ${err.message}`,
            });
          });

          upstreamWs.on("close", (code) => {
            sendJson(clientWs, {
              type: "status",
              status: "disconnected",
              text: `OpenAI Realtime closed (${code})`,
            });
          });
        }
      } catch (err) {
        sendJson(clientWs, {
          type: "error",
          error:
            err instanceof Error ? err.message : "Failed to initialize STT stream.",
        });
        clientWs.close(1008);
      }
      return;
    }

    if (initialized && isBinary && upstreamWs?.readyState === WebSocket.OPEN) {
      lastAudioReceivedAt = Date.now();
      const audioBuf = Buffer.isBuffer(data) ? data : Buffer.from(data as ArrayBuffer);

      if (activeProvider === "deepgram") {
        upstreamWs.send(audioBuf);
      } else if (activeProvider === "openai_realtime") {
        upstreamWs.send(
          JSON.stringify({
            type: "input_audio_buffer.append",
            audio: audioBuf.toString("base64"),
          })
        );
      }
    }
  });

  clientWs.on("close", () => {
    clearInterval(heartbeat);
    cleanupUpstream();
  });

  clientWs.on("error", () => {
    clearInterval(heartbeat);
    cleanupUpstream();
  });
});

server.listen(PORT, () => {
  console.log(`[stt-ws-relay] Listening on ws://localhost:${PORT}`);
});
