// These globals exist only in the AudioWorklet scope.
export {};
declare const sampleRate: number;
declare class AudioWorkletProcessor {
  readonly port: MessagePort;
}
declare function registerProcessor(name: string, processor: typeof WakeMicrophone): void;

const packetSize = Math.round(sampleRate / 10); // 100 ms of mono PCM
const maxPending = 4;

class WakeMicrophone extends AudioWorkletProcessor {
  private buffer = new Float32Array(packetSize);
  private offset = 0;
  private pending = 0;

  constructor() {
    super();
    this.port.onmessage = () => { this.pending--; };
  }

  // A slow or suspended worker can hold at most four unacknowledged packets.
  private flush() {
    if (this.pending < maxPending) {
      this.pending++;
      this.port.postMessage(this.buffer, [this.buffer.buffer]);
      this.buffer = new Float32Array(packetSize);
    }
    this.offset = 0;
  }

  process(inputs: Float32Array[][]) {
    const mono = inputs[0]?.[0];
    if (!mono) return true;
    let start = 0;
    while (start < mono.length) {
      const count = Math.min(packetSize - this.offset, mono.length - start);
      this.buffer.set(mono.subarray(start, start + count), this.offset);
      this.offset += count;
      start += count;
      if (this.offset === packetSize) this.flush();
    }
    // Keep processing without copying microphone audio to the output.
    return true;
  }
}

registerProcessor("hey-bb-microphone", WakeMicrophone);
