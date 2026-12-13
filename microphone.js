// Runs on the Web Audio rendering thread. The detector acknowledges each
// packet so a slow or suspended worker can't retain an unbounded recording.
class WakeMicrophone extends AudioWorkletProcessor {
  constructor() {
    super();
    this.length = Math.round(sampleRate / 10);
    this.buffer = new Float32Array(this.length);
    this.offset = 0;
    this.pending = 0;
    this.port.onmessage = () => { this.pending--; };
  }

  process(inputs) {
    const mono = inputs[0]?.[0];
    if (!mono) return true;
    let start = 0;
    while (start < mono.length) {
      const count = Math.min(this.length - this.offset, mono.length - start);
      this.buffer.set(mono.subarray(start, start + count), this.offset);
      this.offset += count;
      start += count;
      if (this.offset === this.length) {
        if (this.pending < 4) {
          this.pending++;
          this.port.postMessage(this.buffer, [this.buffer.buffer]);
          this.buffer = new Float32Array(this.length);
        }
        this.offset = 0;
      }
    }
    // No microphone audio is copied to the output.
    return true;
  }
}

registerProcessor("wake-bb-microphone", WakeMicrophone);
