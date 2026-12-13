import { createKeywordSpotter, initKWSModule } from "./kws/core.js";

async function read(path) {
  const response = await fetch(new URL(path, import.meta.url));
  if (!response.ok) throw new Error(path + " returned HTTP " + response.status);
  return response;
}

async function initialize({ port, sampleRate, threshold }) {
  const model = {
    encoder: "/encoder.onnx", decoder: "/decoder.onnx", joiner: "/joiner.onnx", tokens: "/tokens.txt",
  };
  const runtime = await initKWSModule();
  await Promise.all(Object.values(model).map(async file => {
    const bytes = await (await read("./model" + file)).arrayBuffer();
    runtime.FS.writeFile(file, new Uint8Array(bytes));
  }));
  const keywords = await (await read("./wake-keywords.txt")).text();
  const matches = keywords.trim().split(/\r?\n/).map(line => ({
    tokens: line.trim().split(/\s+/).slice(0, -1),
  }));
  const spotter = createKeywordSpotter(runtime, {
    model,
    keywords: [{ label: "hey bb", matches, score: 1.5, threshold: Math.max(0.000001, threshold) }],
  });
  let paused = false;
  let ready = false;
  self.onmessage = ({ data }) => {
    if (data === "resume") {
      spotter.reset();
      paused = false;
    }
  };
  port.onmessage = ({ data }) => {
    try {
      if (paused) return;
      const hits = spotter.processAudio(data, sampleRate);
      if (!ready) {
        ready = true;
        self.postMessage("listening");
      }
      if (hits.length) {
        paused = true;
        self.postMessage("wake");
      }
    } catch (error) {
      paused = true;
      fail(error);
    } finally {
      port.postMessage("consumed");
    }
  };
  self.postMessage("ready");
}

function fail(error) {
  self.postMessage({ error: String(error) });
}

self.onmessage = ({ data }) => initialize(data).catch(fail);
