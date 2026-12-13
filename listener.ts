export const api = "/api/v1/plugins/wake-bb/http";

export async function desktopId() {
  const desktop = (window as Window & {
    bbDesktop?: { browser?: { getTarget?: () => Promise<{ hostId: string } | null> } };
  }).bbDesktop;
  // A connected web browser must never acquire the desktop's microphone.
  if (!desktop) return;
  const target = await desktop.browser?.getTarget?.().catch(() => null);
  if (target?.hostId) return target.hostId;
  const key = "wake-bb:desktop-id";
  const id = localStorage.getItem(key) ?? crypto.randomUUID();
  localStorage.setItem(key, id);
  return id;
}

export type Phase = "starting" | "listening" | "paused" | "blocked" | "unavailable" | "needs-handsfree";

// A desktop can advertise its capabilities without asking for permission,
// enumerating microphones, or starting an audio context.
export function desktopFeatures() {
  const platform = navigator.platform;
  return {
    platform: /^Win/.test(platform) ? "Windows" : /^Mac/.test(platform) ? "macOS" :
      /^Linux/.test(platform) ? "Linux" : "other",
    mediaDevices: typeof navigator.mediaDevices?.getUserMedia === "function",
    webAudio: typeof AudioContext !== "undefined" && typeof AudioWorkletNode !== "undefined",
    webAssembly: typeof WebAssembly !== "undefined",
    locks: Boolean(navigator.locks),
    webRTC: typeof RTCPeerConnection !== "undefined",
  };
}

export async function reportPhase(hostId: string, phase: Phase) {
  const response = await fetch(api + "/listener", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ hostId, phase }),
    signal: AbortSignal.timeout(5_000),
  });
  return response.status;
}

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
  onWake: () => Promise<void>;
};

// The Web Lock is held for the lifetime of this stream, including calls.
// Audio travels directly from the worklet to a dedicated worker.
export async function listen({ microphone, threshold, signal, onPhase, onWake }: Options) {
  let stream: MediaStream | undefined;
  let context: AudioContext | undefined;
  let worker: Worker | undefined;
  let timeout: number | undefined;
  const lifetime = Promise.withResolvers<void>();
  const abort = () => lifetime.resolve();
  const fail = (error: unknown) => lifetime.reject(error);
  function close() {
    window.clearTimeout(timeout);
    stream?.getTracks().forEach(track => track.stop());
    worker?.terminate();
    void context?.close();
    lifetime.resolve();
  }
  signal.throwIfAborted();
  signal.addEventListener("abort", abort, { once: true });
  try {
    onPhase("starting");
    const constraints = await selectInput(microphone);
    signal.throwIfAborted();
    stream = await navigator.mediaDevices.getUserMedia(constraints);
    signal.throwIfAborted();
    context = new AudioContext();
    await context.audioWorklet.addModule(api + "/microphone.js");
    signal.throwIfAborted();
    const node = new AudioWorkletNode(context, "wake-bb-microphone", {
      channelCount: 1, channelCountMode: "explicit", outputChannelCount: [1],
    });
    const source = context.createMediaStreamSource(stream);
    const detector = worker = new Worker(api + "/detector.js", { type: "module", name: "wake-bb" });
    detector.onerror = event => fail(new Error(event.message || "Could not load the wake detector"));
    node.onprocessorerror = () => fail(new Error("Microphone processing stopped"));
    stream.getAudioTracks()[0].onended = () => fail(new Error("Microphone disconnected"));
    detector.onmessage = ({ data }) => {
      if (signal.aborted) return;
      if (data === "ready") {
        source.connect(node).connect(context!.destination);
      } else if (data === "listening") {
        window.clearTimeout(timeout);
        onPhase("listening");
      } else if (data === "wake") {
        onPhase("paused");
        source.disconnect();
        void onWake().catch(error => console.warn("wake-bb → Handsfree:", error)).finally(() => {
          if (signal.aborted || !stream?.active) return;
          detector.postMessage("resume");
          source.connect(node);
          onPhase("listening");
        });
      } else if (data?.error) {
        fail(new Error(data.error));
      }
    };
    detector.postMessage({ port: node.port, sampleRate: context.sampleRate, threshold }, [node.port]);
    void context.resume().catch(fail);
    timeout = window.setTimeout(() => fail(new Error("No audio from the desktop. Check microphone access and retry.")), 45_000);
    await lifetime.promise;
  } finally {
    signal.removeEventListener("abort", abort);
    close();
  }
}
