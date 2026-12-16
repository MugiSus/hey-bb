// Only these messages cross the desktop/worker boundary. PCM goes over the
// transferred port directly from the audio worklet to the detector.
export type DetectorInit = {
  port: MessagePort;
  sampleRate: number;
  threshold: number;
};
export type DetectorCommand = DetectorInit | "resume";
export type DetectorEvent = "ready" | "listening" | "wake" | { error: string };
