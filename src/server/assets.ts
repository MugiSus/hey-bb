import { createHash } from "node:crypto";
import { access, readFile, readdir } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { BbPluginApi } from "@get-bb/plugin-sdk";

const modelFiles = [
  { name: "encoder.onnx", sha256: "1e721676515bcd42a186979733981213c66c80db680e1cc582dfedf3be76e678" },
  { name: "decoder.onnx", sha256: "e40ff43297abe815e8898494c17e71bba2152d9d40fa3eb803f75d0f7533329a" },
  { name: "joiner.onnx", sha256: "eae9da0c7e1e6c6a3f4cc42d167899c388f6c6701b94cb96320e4f55df79624c" },
  { name: "tokens.txt", sha256: "fd2ded4050a55d2b1578870ba8697d02371980217806b7558bd0a5cc60f3ba53" },
];

async function pluginRoot(entry: string) {
  // Local installs run server.ts. Managed installs run dist/server.js.
  const directory = dirname(fileURLToPath(entry));
  for (const root of [directory, dirname(directory)]) {
    if (await access(join(root, "wake-keywords.txt")).then(() => true, () => false)) return root;
  }
  throw new Error("Missing wake-keywords.txt");
}

function parseKeyword(text: string) {
  const lines = text.trim().split(/\r?\n/).filter(line => line.trim());
  let label: string | undefined;
  const matches = [];
  for (const line of lines) {
    const tokens = line.trim().split(/\s+/);
    const tag = tokens.pop();
    if (!tokens.length || !tag?.startsWith("@") || tag.length === 1 || (label && tag !== label)) {
      throw new Error("Each keyword line must end with the same @phrase");
    }
    label = tag;
    matches.push({ tokens });
  }
  if (!label) throw new Error("No wake word defined");
  return { label: label.slice(1).replaceAll("-", " "), matches };
}

async function readAsset(name: string, path: string, expected?: string) {
  const data = await readFile(path);
  if (!data.length || (expected && createHash("sha256").update(data).digest("hex") !== expected)) {
    throw new Error("Invalid wake-bb file " + name);
  }
  return new Uint8Array(data);
}

// Register only the files the desktop needs. The pinned ESM entry imports one
// hashed sibling and locates prebuilt/kws.wasm relative to its own URL.
export async function registerAssets(bb: BbPluginApi, entry: string) {
  const root = await pluginRoot(entry);
  const keyword = parseKeyword(await readFile(join(root, "wake-keywords.txt"), "utf8"));
  const dist = dirname(createRequire(entry).resolve("@sherpaw/kws/core"));
  const runtime = (await readdir(dist)).find(name => /^wasm-[\w-]+\.js$/.test(name));
  if (!runtime) throw new Error("Missing @sherpaw/kws runtime");
  const files: Array<() => Promise<Uint8Array>> = [];
  function asset(path: string, source: string, type: string, sha256?: string) {
    const read = () => readAsset(path, source, sha256);
    files.push(read);
    bb.http.route("GET", "/" + path, async () => {
      return new Response(await read(), {
        headers: { "Content-Type": type, "Cache-Control": "private, no-cache" },
      });
    });
  }
  asset("ready-chime.wav", join(root, "ready-chime.wav"), "audio/wav");
  bb.http.route("GET", "/keyword", context => context.json(keyword));
  for (const name of ["detector.js", "microphone.js"]) asset(name, join(root, name), "text/javascript");
  for (const name of ["core.js", runtime]) asset("kws/" + name, join(dist, name), "text/javascript");
  asset("kws/prebuilt/kws.wasm", join(dist, "prebuilt", "kws.wasm"), "application/wasm");
  for (const { name, sha256 } of modelFiles) {
    asset("model/" + name, join(root, "model", name), "application/octet-stream", sha256);
  }
  return {
    phrase: keyword.label,
    async verify() {
      for (const read of files) await read();
    },
  };
}
