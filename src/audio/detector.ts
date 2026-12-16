import type { KeywordEntry, KWSModel } from "@sherpaw/kws/core";
import { createKeywordSpotter, initKWSModule } from "./kws/core.js";
import type { DetectorCommand, DetectorEvent, DetectorInit } from "./protocol";

declare const self: {
  onmessage: (message: MessageEvent<DetectorCommand>) => void;
  postMessage(event: DetectorEvent): void;
};

const model: KWSModel = {
  encoder: "/encoder.onnx", decoder: "/decoder.onnx", joiner: "/joiner.onnx", tokens: "/tokens.txt",
};

async function read(path: string) {
  const response = await fetch(new URL(path, import.meta.url));
  if (!response.ok) throw new Error(path + " returned HTTP " + response.status);
  return response;
}

async function loadSpotter(threshold: number) {
  const runtime = await initKWSModule();
  await Promise.all(Object.values(model).map(async file => {
    const bytes = await (await read("./model" + file)).arrayBuffer();
    runtime.FS.writeFile(file, new Uint8Array(bytes));
  }));
  const keyword: KeywordEntry = await (await read("./keyword")).json();
  return createKeywordSpotter(runtime, {
    model,
    keywords: [{ ...keyword, score: 1.5, threshold: Math.max(0.000001, threshold) }],
  });
}

function fail(error: unknown) {
  self.postMessage({ error: String(error) });
}

async function initialize({ port, sampleRate, threshold }: DetectorInit) {
  const spotter = await loadSpotter(threshold);
  let phase: "starting" | "listening" | "paused" = "starting";
  self.onmessage = ({ data }) => {
    if (data !== "resume") return;
    spotter.reset();
    phase = "listening";
  };
  port.onmessage = ({ data }: MessageEvent<Float32Array>) => {
    try {
      if (phase === "paused") return;
      const hits = spotter.processAudio(data, sampleRate);
      if (phase === "starting") {
        phase = "listening";
        self.postMessage("listening");
      }
      if (hits.length) {
        phase = "paused";
        self.postMessage("wake");
      }
    } catch (error) {
      phase = "paused";
      fail(error);
    } finally {
      port.postMessage("consumed");
    }
  };
  self.postMessage("ready");
}

self.onmessage = ({ data }) => {
  if (data !== "resume") void initialize(data).catch(fail);
};
