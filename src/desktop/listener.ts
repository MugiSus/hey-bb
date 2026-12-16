import type { DetectorCommand, DetectorEvent } from "../audio/protocol";
import type { Phase } from "../protocol";
import { api } from "./api";

async function selectInput(name: string): Promise<MediaStreamConstraints> {
  const audio: MediaTrackConstraints = { channelCount: 1, echoCancellation: true };
  if (name && name !== "@DEFAULT_SOURCE@") {
    const devices = await navigator.mediaDevices.enumerateDevices();
    const match = devices.find(d => d.kind === "audioinput" && (d.label === name || d.deviceId === name));
    if (!match) throw new Error("Selected microphone unavailable. Clear the Microphone field to use the default.");
    audio.deviceId = { exact: match.deviceId };
  }
  return { audio };
}

type Options = {
  microphone: string;
  threshold: number;
  signal: AbortSignal;
  onPhase: (phase: Phase) => void;
  onWake: (playCue: () => void) => Promise<void>;
};

function loadCue() {
  const cue = new Audio(api + "/ready-chime.wav");
  cue.preload = "auto";
  cue.load();
  return () => {
    cue.currentTime = 0;
    void cue.play().catch(error => console.warn("hey-bb recognition sound:", error));
  };
}

// The Web Lock is held for this stream's lifetime, including Handsfree calls.
export async function listen(options: Options) {
  const { signal, microphone, onPhase } = options;
  signal.throwIfAborted();
  onPhase("starting");
  const constraints = await selectInput(microphone);
  signal.throwIfAborted();
  const stream = await navigator.mediaDevices.getUserMedia(constraints);
  let audio: AudioContext | undefined;
  try {
    signal.throwIfAborted();
    audio = new AudioContext();
    const playCue = loadCue();
    await audio.audioWorklet.addModule(api + "/microphone.js");
    signal.throwIfAborted();
    await runDetector(audio, stream, playCue, options);
  } finally {
    stream.getTracks().forEach(track => track.stop());
    await audio?.close();
  }
}

async function runDetector(audio: AudioContext, stream: MediaStream, playCue: () => void, options: Options) {
  const { signal, threshold, onPhase, onWake } = options;
  const [track] = stream.getAudioTracks();
  if (!track || track.readyState === "ended") throw new Error("Microphone disconnected");
  const node = new AudioWorkletNode(audio, "hey-bb-microphone", {
    channelCount: 1, channelCountMode: "explicit", outputChannelCount: [1],
  });
  const source = audio.createMediaStreamSource(stream);
  const detector = new Worker(api + "/detector.js", { type: "module", name: "hey-bb" });
  const { promise, resolve, reject } = Promise.withResolvers<void>();
  const abort = () => resolve();
  const fail = (message: string) => reject(new Error(message));
  const timeout = window.setTimeout(() => fail("No audio from the desktop. Check microphone access and retry."), 45_000);

  function send(command: DetectorCommand) {
    detector.postMessage(command, command === "resume" ? [] : [command.port]);
  }

  async function handleWake() {
    onPhase("paused");
    source.disconnect();
    await onWake(playCue).catch(error => console.warn("hey-bb → Handsfree:", error));
    if (signal.aborted || !stream.active) return;
    send("resume");
    source.connect(node);
    onPhase("listening");
  }

  signal.addEventListener("abort", abort, { once: true });
  try {
    detector.onerror = event => fail(event.message || "Could not load the wake detector");
    node.onprocessorerror = () => fail("Microphone processing stopped");
    track.onended = () => fail("Microphone disconnected");
    detector.onmessage = ({ data }: MessageEvent<DetectorEvent>) => {
      if (signal.aborted) return;
      switch (data) {
        case "ready":
          source.connect(node).connect(audio.destination);
          break;
        case "listening":
          window.clearTimeout(timeout);
          onPhase("listening");
          break;
        case "wake":
          void handleWake().catch(reject);
          break;
        default:
          fail(data.error);
      }
    };
    send({ port: node.port, sampleRate: audio.sampleRate, threshold });
    void audio.resume().catch(reject);
    await promise;
  } finally {
    signal.removeEventListener("abort", abort);
    track.onended = null;
    window.clearTimeout(timeout);
    detector.terminate();
  }
}
