class PcmCaptureWorkletProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this._buffer = [];
    // Send ~64 ms chunks at 16 kHz (1024 samples) for lower STT framing latency
    this._targetChunkSamples = 1024;
    this._framesSinceLevel = 0;
  }

  process(inputs) {
    const input = inputs[0];
    if (!input || input.length === 0) return true;
    const channelData = input[0];
    if (!channelData || channelData.length === 0) return true;

    const ratio = sampleRate / 16000;
    let sumSquares = 0;
    let sampleCount = 0;

    if (ratio <= 1.01) {
      for (let i = 0; i < channelData.length; i++) {
        const sample = Math.max(-1, Math.min(1, channelData[i]));
        sumSquares += sample * sample;
        sampleCount++;
        this._buffer.push(sample);
      }
    } else {
      for (let outIdx = 0; outIdx * ratio < channelData.length; outIdx++) {
        const start = Math.floor(outIdx * ratio);
        const end = Math.min(channelData.length, Math.floor((outIdx + 1) * ratio));
        let acc = 0;
        let count = 0;
        for (let j = start; j < end; j++) {
          acc += channelData[j];
          count++;
        }
        const avg = count > 0 ? acc / count : channelData[start];
        const clamped = Math.max(-1, Math.min(1, avg));
        sumSquares += clamped * clamped;
        sampleCount++;
        this._buffer.push(clamped);
      }
    }

    const rms = Math.sqrt(sumSquares / Math.max(1, sampleCount));
    this._framesSinceLevel++;

    if (this._buffer.length >= this._targetChunkSamples) {
      const slice = this._buffer.splice(0, this._targetChunkSamples);
      const pcm16 = new Int16Array(slice.length);
      for (let i = 0; i < slice.length; i++) {
        const s = slice[i];
        pcm16[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
      }
      this.port.postMessage(
        { type: "audio", pcm16: pcm16.buffer, rms },
        [pcm16.buffer]
      );
      this._framesSinceLevel = 0;
    } else if (this._framesSinceLevel >= 8) {
      // Throttle UI meter updates (~15 Hz instead of 125 Hz)
      this.port.postMessage({ type: "level", rms });
      this._framesSinceLevel = 0;
    }

    return true;
  }
}

registerProcessor("pcm-capture-worklet", PcmCaptureWorkletProcessor);
