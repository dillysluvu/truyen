/**
 * Dedicated AudioWorkletProcessor for low-overhead mono microphone capture.
 * Buffers 2048 Float32 PCM samples and transfers them off the audio thread
 * without using deprecated main-thread ScriptProcessorNode.
 */
class MicCaptureProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this._chunkSize = 2048;
    this._buffer = new Float32Array(this._chunkSize);
    this._offset = 0;
  }

  process(inputs) {
    const input = inputs[0];
    if (!input || input.length === 0) return true;
    const ch0 = input[0];
    if (!ch0 || ch0.length === 0) return true;

    let read = 0;
    while (read < ch0.length) {
      const space = this._chunkSize - this._offset;
      const take = Math.min(space, ch0.length - read);
      this._buffer.set(ch0.subarray(read, read + take), this._offset);
      this._offset += take;
      read += take;

      if (this._offset >= this._chunkSize) {
        const out = this._buffer;
        this.port.postMessage(out, [out.buffer]);
        this._buffer = new Float32Array(this._chunkSize);
        this._offset = 0;
      }
    }

    return true;
  }
}

registerProcessor("mic-capture-processor", MicCaptureProcessor);
