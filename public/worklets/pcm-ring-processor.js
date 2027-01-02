/**
 * Dedicated AudioWorklet processor implementing a lock-free style ring buffer
 * with jitter pre-buffer priming, click-free underrun fade-out, and linear
 * resampling for low-latency, jank-free PCM TTS streaming.
 *
 * Accepts messages from main thread:
 * - { type: "push", samples: Float32Array, sourceRate?: number }
 * - { type: "rate", value: number }
 * - { type: "eof" }
 * - { type: "reset" }
 *
 * Posts back:
 * - { type: "drained" } once eof was received and buffer playback completed
 */
class PcmRingProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    // Initial capacity: 12 seconds at output sampleRate
    this._capacity = Math.max(48000, Math.floor(sampleRate * 12));
    this._buffer = new Float32Array(this._capacity);
    this._readIdx = 0;
    this._writeIdx = 0;
    this._available = 0;
    this._sourceRate = 24000;
    this._playbackRate = 1.0;
    this._phase = 0;
    this._eof = false;
    this._drainedSent = false;
    this._primed = false;
    this._underrunReprime = false;
    this._lastSample = 0;
    this._fadeRemaining = 0;

    this.port.onmessage = (event) => {
      const msg = event.data;
      if (!msg || typeof msg !== "object") return;

      if (msg.type === "reset") {
        this._readIdx = 0;
        this._writeIdx = 0;
        this._available = 0;
        this._phase = 0;
        this._eof = false;
        this._drainedSent = false;
        this._primed = false;
        this._underrunReprime = false;
        this._lastSample = 0;
        this._fadeRemaining = 0;
        return;
      }

      if (msg.type === "rate") {
        const val = Number(msg.value);
        if (Number.isFinite(val)) {
          this._playbackRate = Math.max(0.5, Math.min(2.5, val));
        }
        return;
      }

      if (msg.type === "eof") {
        this._eof = true;
        this._primed = true;
        if (this._available <= 1 && !this._drainedSent) {
          this._drainedSent = true;
          this.port.postMessage({ type: "drained" });
        }
        return;
      }

      if (msg.type === "push" && msg.samples instanceof Float32Array) {
        if (Number.isFinite(msg.sourceRate) && msg.sourceRate > 0) {
          this._sourceRate = msg.sourceRate;
        }
        this._eof = false;
        this._drainedSent = false;
        this._pushSamples(msg.samples);
      }
    };
  }

  _ensureCapacity(needed) {
    if (needed <= this._capacity) return;
    let nextCap = this._capacity;
    while (nextCap < needed) {
      nextCap *= 2;
    }
    const nextBuf = new Float32Array(nextCap);
    const firstPart = Math.min(this._available, this._capacity - this._readIdx);
    nextBuf.set(this._buffer.subarray(this._readIdx, this._readIdx + firstPart), 0);
    if (this._available > firstPart) {
      nextBuf.set(this._buffer.subarray(0, this._available - firstPart), firstPart);
    }
    this._buffer = nextBuf;
    this._capacity = nextCap;
    this._readIdx = 0;
    this._writeIdx = this._available;
  }

  _pushSamples(samples) {
    const len = samples.length;
    if (len === 0) return;
    // Cap growth around 60s of source audio to stay within RAM budget
    const maxCap = Math.max(this._capacity, this._sourceRate * 60);
    if (this._available + len > maxCap) {
      const drop = Math.min(this._available, this._available + len - maxCap);
      this._readIdx = (this._readIdx + drop) % this._capacity;
      this._available -= drop;
    }
    this._ensureCapacity(this._available + len);

    const spaceToEnd = this._capacity - this._writeIdx;
    if (len <= spaceToEnd) {
      this._buffer.set(samples, this._writeIdx);
      this._writeIdx = (this._writeIdx + len) % this._capacity;
    } else {
      this._buffer.set(samples.subarray(0, spaceToEnd), this._writeIdx);
      this._buffer.set(samples.subarray(spaceToEnd), 0);
      this._writeIdx = len - spaceToEnd;
    }
    this._available += len;
  }

  process(_inputs, outputs) {
    const output = outputs[0];
    if (!output || output.length === 0) return true;

    const ch0 = output[0];
    const step = (this._sourceRate / sampleRate) * this._playbackRate;
    const primeThreshold = this._underrunReprime
      ? Math.floor(this._sourceRate * 0.045)
      : Math.floor(this._sourceRate * 0.09);

    for (let i = 0; i < ch0.length; i += 1) {
      if (!this._primed) {
        if (this._available >= primeThreshold || (this._eof && this._available > 0)) {
          this._primed = true;
          this._underrunReprime = false;
          this._fadeRemaining = 0;
        } else {
          if (this._fadeRemaining > 0) {
            const sample = this._lastSample * (this._fadeRemaining / 32);
            ch0[i] = sample;
            this._fadeRemaining -= 1;
            if (this._fadeRemaining === 0) {
              this._lastSample = 0;
            }
          } else {
            ch0[i] = 0;
          }
          continue;
        }
      }

      if (this._available <= 0) {
        if (!this._eof) {
          // Click-free 32-sample fade-out and re-prime 45ms before resuming
          this._primed = false;
          this._underrunReprime = true;
          this._fadeRemaining = 32;
          const sample = this._lastSample * (this._fadeRemaining / 32);
          ch0[i] = sample;
          this._fadeRemaining -= 1;
        } else {
          ch0[i] = 0;
          this._lastSample = 0;
        }
        continue;
      }

      const s0 = this._buffer[this._readIdx];
      const s1 =
        this._available > 1
          ? this._buffer[(this._readIdx + 1) % this._capacity]
          : s0;
      const frac = this._phase;
      const sample = s0 + (s1 - s0) * frac;
      ch0[i] = sample;
      this._lastSample = sample;

      this._phase += step;
      if (this._phase >= 1) {
        const advance = Math.floor(this._phase);
        this._phase -= advance;
        const consumed = Math.min(advance, this._available);
        this._readIdx = (this._readIdx + consumed) % this._capacity;
        this._available -= consumed;
      }
    }

    // Mirror mono signal to any additional output channels
    for (let c = 1; c < output.length; c += 1) {
      output[c].set(ch0);
    }

    if (this._eof && this._available <= 0 && !this._drainedSent) {
      this._drainedSent = true;
      this.port.postMessage({ type: "drained" });
    }

    return true;
  }
}

registerProcessor("pcm-ring-processor", PcmRingProcessor);
