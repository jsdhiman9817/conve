export type AudioSourceType = "microphone" | "display_audio";

export interface AudioDeviceInfo {
  deviceId: string;
  label: string;
}

export interface AudioCaptureCallbacks {
  onPcmChunk: (pcm16: ArrayBuffer, capturedAtMs: number) => void;
  onLevel: (rms: number) => void;
  onError: (message: string) => void;
}

export async function listMicrophoneDevices(): Promise<AudioDeviceInfo[]> {
  if (typeof navigator === "undefined" || !navigator.mediaDevices?.enumerateDevices) {
    return [];
  }
  const devices = await navigator.mediaDevices.enumerateDevices();
  return devices
    .filter((d) => d.kind === "audioinput")
    .map((d, idx) => ({
      deviceId: d.deviceId,
      label: d.label || `Microphone ${idx + 1}`,
    }));
}

export function encodeWavFromPcm16(pcmChunks: Int16Array[], sampleRate = 16000): Blob {
  const totalSamples = pcmChunks.reduce((sum, chunk) => sum + chunk.length, 0);
  const buffer = new ArrayBuffer(44 + totalSamples * 2);
  const view = new DataView(buffer);

  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeStr(0, "RIFF");
  view.setUint32(4, 36 + totalSamples * 2, true);
  writeStr(8, "WAVE");
  writeStr(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, "data");
  view.setUint32(40, totalSamples * 2, true);

  let offset = 44;
  for (const chunk of pcmChunks) {
    for (let i = 0; i < chunk.length; i++) {
      view.setInt16(offset, chunk[i], true);
      offset += 2;
    }
  }

  return new Blob([buffer], { type: "audio/wav" });
}

export class LiveAudioCapture {
  private stream: MediaStream | null = null;
  private audioCtx: AudioContext | null = null;
  private sourceNode: MediaStreamAudioSourceNode | null = null;
  private workletNode: AudioWorkletNode | null = null;
  private scriptNode: ScriptProcessorNode | null = null;

  async start(
    sourceType: AudioSourceType,
    deviceId: string | undefined,
    callbacks: AudioCaptureCallbacks
  ): Promise<void> {
    if (typeof navigator === "undefined" || !navigator.mediaDevices) {
      throw new Error("Audio capture is not supported in this browser.");
    }

    try {
      if (sourceType === "display_audio") {
        if (!navigator.mediaDevices.getDisplayMedia) {
          throw new Error(
            "System/meeting tab audio capture is not supported on this browser or mobile device."
          );
        }
        const displayStream = await navigator.mediaDevices.getDisplayMedia({
          video: true,
          audio: {
            echoCancellation: true,
            noiseSuppression: true,
          },
        });
        const audioTracks = displayStream.getAudioTracks();
        if (audioTracks.length === 0) {
          displayStream.getTracks().forEach((t) => t.stop());
          throw new Error(
            "No audio track was shared. Select a browser tab or window and enable 'Share audio'."
          );
        }
        // Stop unneeded video tracks immediately to save battery/CPU
        displayStream.getVideoTracks().forEach((t) => t.stop());
        this.stream = new MediaStream(audioTracks);
      } else {
        this.stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            ...(deviceId ? { deviceId: { exact: deviceId } } : {}),
            channelCount: 1,
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
          },
        });
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === "NotAllowedError") {
        throw new Error(
          "Microphone permission was denied. Please allow microphone access in your browser settings and retry."
        );
      }
      if (err instanceof DOMException && err.name === "NotFoundError") {
        throw new Error("No microphone device was found on this device.");
      }
      throw err;
    }

    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext })
        .webkitAudioContext;

    this.audioCtx = new AudioCtx();
    if (this.audioCtx.state === "suspended") {
      await this.audioCtx.resume();
    }

    this.sourceNode = this.audioCtx.createMediaStreamSource(this.stream);

    if (this.audioCtx.audioWorklet) {
      try {
        await this.audioCtx.audioWorklet.addModule("/worklets/pcm-capture-worklet.js");
        this.workletNode = new AudioWorkletNode(this.audioCtx, "pcm-capture-worklet");
        this.workletNode.port.onmessage = (event) => {
          const msg = event.data as {
            type: "audio" | "level";
            pcm16?: ArrayBuffer;
            rms: number;
          };
          callbacks.onLevel(Math.min(1, msg.rms * 4));
          if (msg.type === "audio" && msg.pcm16) {
            callbacks.onPcmChunk(msg.pcm16, Date.now());
          }
        };
        const silentSink = this.audioCtx.createGain();
        silentSink.gain.value = 0;
        this.sourceNode.connect(this.workletNode);
        this.workletNode.connect(silentSink);
        silentSink.connect(this.audioCtx.destination);
        return;
      } catch {
        // Fall back to ScriptProcessorNode below if AudioWorklet fails to load
      }
    }

    this.setupScriptProcessorFallback(callbacks);
  }

  private setupScriptProcessorFallback(callbacks: AudioCaptureCallbacks) {
    if (!this.audioCtx || !this.sourceNode) return;
    const bufferSize = 4096;
    const processor = this.audioCtx.createScriptProcessor(bufferSize, 1, 1);
    const ratio = this.audioCtx.sampleRate / 16000;

    processor.onaudioprocess = (event) => {
      const input = event.inputBuffer.getChannelData(0);
      let sumSquares = 0;
      const outLen = Math.floor(input.length / ratio);
      const pcm16 = new Int16Array(outLen);

      for (let i = 0; i < outLen; i++) {
        const idx = Math.min(input.length - 1, Math.floor(i * ratio));
        const s = Math.max(-1, Math.min(1, input[idx]));
        sumSquares += s * s;
        pcm16[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
      }

      const rms = Math.sqrt(sumSquares / Math.max(1, outLen));
      callbacks.onLevel(Math.min(1, rms * 4));
      callbacks.onPcmChunk(pcm16.buffer, Date.now());
    };

    const silentSink = this.audioCtx.createGain();
    silentSink.gain.value = 0;
    this.scriptNode = processor;
    this.sourceNode.connect(processor);
    processor.connect(silentSink);
    silentSink.connect(this.audioCtx.destination);
  }

  async stop(): Promise<void> {
    if (this.workletNode) {
      this.workletNode.disconnect();
      this.workletNode = null;
    }
    if (this.scriptNode) {
      this.scriptNode.disconnect();
      this.scriptNode = null;
    }
    if (this.sourceNode) {
      this.sourceNode.disconnect();
      this.sourceNode = null;
    }
    if (this.stream) {
      this.stream.getTracks().forEach((t) => t.stop());
      this.stream = null;
    }
    if (this.audioCtx) {
      await this.audioCtx.close().catch(() => {});
      this.audioCtx = null;
    }
  }
}
