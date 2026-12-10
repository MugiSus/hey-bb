import { execFile, spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { once } from "node:events";
import { access, mkdir, mkdtemp, readFile, readdir, rename, rm } from "node:fs/promises";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { z } from "zod";
import { readHandsfreeCall, stopHandsfree, type HandsfreeCall } from "./handsfree";

const exec = promisify(execFile);
const openWindowTimeout = 15_000;
const callLeaseTime = 60_000;
const desktopLauncher = "/usr/bin/bb";
const wakePhrase = "howdy bb";
const keywordModel = "sherpa-onnx-kws-zipformer-gigaspeech-3.3M-2024-01-01";
const keywordFiles = [
  "tokens.txt",
  "encoder-epoch-12-avg-2-chunk-16-left-64.int8.onnx",
  "decoder-epoch-12-avg-2-chunk-16-left-64.int8.onnx",
  "joiner-epoch-12-avg-2-chunk-16-left-64.int8.onnx",
];

type Session = {
  id: string;
  hostId: string;
  claimed: boolean;
  expiresAt: number;
  speechPauseMs: number;
  idleTimeoutMs: number;
  call?: HandsfreeCall;
};

async function pluginFile(name: string) {
  for (const relativePath of ["./" + name, "../" + name]) {
    const path = fileURLToPath(new URL(relativePath, import.meta.url));
    if (await access(path).then(() => true, () => false)) return path;
  }
  throw new Error("wake-bb is missing " + name);
}

async function prepareKeywordModel(directory: string) {
  const target = join(directory, keywordModel);
  if (await access(target).then(() => true, () => false)) return;
  const staging = await mkdtemp(join(directory, "model-download-"));
  try {
    const archive = join(staging, "model.tar.bz2");
    const url = "https://github.com/k2-fsa/sherpa-onnx/releases/download/kws-models/" + keywordModel + ".tar.bz2";
    await exec("/usr/bin/curl", [
      "--proto", "=https", "--fail", "--silent", "--show-error", "--location",
      "--max-filesize", "25000000", "--max-time", "60", "--output", archive, url,
    ], { timeout: 65_000 });
    const digest = createHash("sha256").update(await readFile(archive)).digest("hex");
    if (digest !== "f170013b4716e41b62b9bfd809687c207cef798ef9bc6534d524e17af9b6561a") {
      throw new Error("wake-bb model failed its checksum");
    }
    const files = join(staging, "model");
    await mkdir(files);
    await exec("/usr/bin/tar", [
      "-xjf", archive, "-C", files, "--strip-components=1",
      ...keywordFiles.map(file => join(keywordModel, file)),
    ], { timeout: 10_000 });
    await rename(files, target);
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
}

function runtimeDirectory() {
  return process.env.XDG_RUNTIME_DIR || "/run/user/" + process.getuid?.();
}

async function openDesktop() {
  const runtime = runtimeDirectory();
  const wayland = process.env.WAYLAND_DISPLAY ??
    (await readdir(runtime)).find(name => /^wayland-\d+$/.test(name));
  const child = spawn(desktopLauncher, [], {
    detached: true,
    stdio: "ignore",
    env: {
      ...process.env,
      XDG_RUNTIME_DIR: runtime,
      WAYLAND_DISPLAY: wayland,
      DBUS_SESSION_BUS_ADDRESS: process.env.DBUS_SESSION_BUS_ADDRESS ??
        "unix:path=" + join(runtime, "bus"),
    },
  });
  await once(child, "spawn");
  child.unref();
}

export default function activate(bb: BbPluginApi) {
  const settings = bb.settings.define({
    enabled: { type: "boolean", label: "Listen for the wake word", default: false },
    "desktop-host-id": { type: "string", label: "bb desktop host ID", default: "" },
    microphone: { type: "string", label: "PulseAudio input", default: "@DEFAULT_SOURCE@" },
    threshold: {
      type: "number",
      label: "Detection threshold",
      description: `Lower values make ${wakePhrase} easier to trigger.`,
      default: 0.1,
      experimental_schema: z.number().min(0).max(1),
    },
    "speech-pause-ms": {
      type: "number",
      label: "Pause before replying (ms)",
      description: "Time Handsfree waits after your speech pauses during a wake-started call.",
      default: 3_000,
      experimental_schema: z.number().int().nonnegative(),
    },
    "idle-timeout-ms": {
      type: "number",
      label: "Wait for speech (ms)",
      description: "Time to wait for a first request or a follow-up before closing Handsfree.",
      default: 5_000,
      experimental_schema: z.number().int().positive(),
    },
  });

  let settingsChanged = new AbortController();
  settings.onChange(() => {
    const previous = settingsChanged;
    settingsChanged = new AbortController();
    previous.abort();
  });

  let setup: Promise<void> | undefined;
  let phase = "disabled";
  let session: Session | undefined;
  let expiration: ReturnType<typeof setTimeout> | undefined;

  async function pythonPath() {
    return join(await bb.storage.experimental_directory(), "venv", "bin", "python");
  }

  function finish(target = session) {
    if (!target || target !== session) return;
    clearTimeout(expiration);
    session = undefined;
  }

  function renewCallLease(target: Session) {
    clearTimeout(expiration);
    target.expiresAt = Date.now() + callLeaseTime;
    expiration = setTimeout(() => {
      if (session !== target) return;
      const nonce = target.call?.nonce;
      finish(target);
      if (nonce) void stopHandsfree(bb, nonce).catch(() => {});
    }, callLeaseTime);
  }

  async function offer(hostId: string, speechPauseMs: number, idleTimeoutMs: number, signal: AbortSignal) {
    if (session) return;
    const target: Session = {
      id: randomUUID(),
      hostId,
      claimed: false,
      expiresAt: Date.now() + openWindowTimeout,
      speechPauseMs,
      idleTimeoutMs,
    };
    session = target;
    expiration = setTimeout(() => {
      if (session === target) bb.log.warn("Handsfree did not acknowledge the wake event");
      finish(target);
    }, openWindowTimeout);
    const launchAt = Date.now() + 700;
    let launched = false;
    while (session === target && !target.claimed && !signal.aborted) {
      bb.realtime.publish("wake", { id: target.id, hostId, expiresAt: target.expiresAt, speechPauseMs, idleTimeoutMs });
      if (!launched && Date.now() >= launchAt) {
        launched = true;
        await openDesktop();
      }
      await delay(250, undefined, { signal });
    }
  }

  bb.http.route("GET", "/ready-chime.wav", async () => {
    const file = await readFile(await pluginFile("ready-chime.wav"));
    return new Response(new Uint8Array(file), {
      headers: { "Content-Type": "audio/wav", "Cache-Control": "private, no-cache" },
    });
  });

  bb.http.route("POST", "/session", async context => {
    const body = await context.req.json().catch(() => null);
    const target = session;
    if (!target || body?.id !== target.id || body?.hostId !== target.hostId || Date.now() >= target.expiresAt) {
      return context.text("This wake event is no longer active", 409);
    }
    if (body.action === "claim" && !target.claimed) {
      target.claimed = true;
      bb.log.info("BB desktop accepted the wake event");
    } else if (!target.claimed) {
      return context.text("Wake event has not been claimed", 409);
    } else if (body.action === "starting" && !target.call &&
        typeof body.client === "string" && /^[\w-]{6,100}$/.test(body.client)) {
      const call = { client: body.client, requestedAt: Date.now() };
      target.call = call;
      renewCallLease(target);
      bb.log.info(body.windowFocused === false
        ? "Handsfree: start requested in background window"
        : "Handsfree: start requested");
    } else if (["already-connected", "control-unavailable"].includes(body.action)) {
      bb.log.info("Handsfree: " + body.action.replaceAll("-", " "));
      finish(target);
    } else if (target.call && body.action === "speech-pause-applied") {
      bb.log.info("Handsfree: speech pause set to " + target.speechPauseMs + " ms");
    } else if (target.call && body.action === "speech-pause-unavailable") {
      bb.log.warn("Handsfree: speech pause update was not confirmed");
    } else if (target.call && body.action === "ready-sound-played") {
      bb.log.info("Handsfree: ready sound played");
    } else if (target.call && body.action === "reply-finished") {
      bb.log.info("Handsfree: reply finished, waiting " + target.idleTimeoutMs + " ms for a follow-up");
    } else if (target.call && body.action === "follow-up-detected") {
      bb.log.info("Handsfree: follow-up detected, continuing the call");
    } else if (target.call && ["observe", "initial-silence", "follow-up-silence"].includes(body.action)) {
      renewCallLease(target);
      const call = target.call;
      const state = await readHandsfreeCall(bb, call);
      if (session !== target) return context.text("Wake event has expired", 409);
      if (state.stopped || (!state.liveAt && Date.now() - call.requestedAt >= openWindowTimeout)) {
        finish(target);
        return context.json({ active: false });
      }
      if (state.liveAt && call.nonce) {
        if (!call.connected) bb.log.info("Handsfree: connected");
        call.connected = true;
        if (body.action !== "observe") {
          await stopHandsfree(bb, call.nonce);
          bb.log.info(body.action === "initial-silence"
            ? "Handsfree: closed while waiting for a first request"
            : "Handsfree: closed while waiting for a follow-up");
          finish(target);
          return context.json({ active: false });
        }
      }
      return context.json({ active: true });
    } else {
      return context.text("Unexpected wake event state", 409);
    }
    return context.json({ ok: true });
  });

  bb.cli.register({
    name: "wake-bb",
    summary: "Prepare and inspect the local wake word listener",
    async run(args) {
      if (args.length === 1 && args[0] === "status") {
        const values = await settings.get();
        return {
          exitCode: 0,
          stdout: JSON.stringify({
            phase, enabled: values.enabled, phrase: wakePhrase, threshold: values.threshold,
            "desktop-host-id": values["desktop-host-id"],
            "speech-pause-ms": values["speech-pause-ms"],
            "idle-timeout-ms": values["idle-timeout-ms"],
            session: session?.call ? "handsfree" : session ? (session.claimed ? "claimed" : "offered") : "idle",
          }),
        };
      }
      if (args.length !== 1 || args[0] !== "prepare") {
        return { exitCode: 1, stderr: "Usage: bb wake-bb status | prepare" };
      }
      if (phase === "starting" || phase === "listening") {
        return { exitCode: 1, stderr: "Turn off listening in wake-bb settings before preparing the runtime" };
      }
      setup ??= (async () => {
        const directory = await bb.storage.experimental_directory();
        const python = await pythonPath();
        await exec("/usr/bin/python3", ["-m", "venv", join(directory, "venv")], { timeout: 40_000 });
        await exec(python, [
          "-m", "pip", "--isolated", "--disable-pip-version-check", "install",
          "--index-url", "https://pypi.org/simple", "--only-binary=:all:", "--no-cache-dir",
          "sherpa-onnx==2.0.4", "numpy==2.5.5",
        ], { timeout: 90_000 });
        await exec(python, [
          "-m", "pip", "--isolated", "--disable-pip-version-check", "uninstall", "--yes",
          "pyopen-wakeword", "webrtcvad-wheels",
        ], { timeout: 10_000 });
        await prepareKeywordModel(directory);
        await exec(python, [await pluginFile("listener.py"), "--help"], { timeout: 10_000 });
      })().finally(() => { setup = undefined; });
      await setup;
      return { exitCode: 0, stdout: "wake-bb runtime is ready" };
    },
  });

  bb.background.service("microphone", {
    async start(stop) {
      while (!stop.aborted) {
        const signal = AbortSignal.any([stop, settingsChanged.signal]);
        const config = await settings.get();
        if (signal.aborted) continue;
        if (!config.enabled) {
          phase = "disabled";
          await once(signal, "abort");
          continue;
        }
        const hostId = config["desktop-host-id"];
        if (!/^host_[\w-]+$/.test(hostId) || !config.microphone || config.microphone.startsWith("-")) {
          phase = "needs configuration";
          await once(signal, "abort");
          continue;
        }

        phase = "starting";
        const python = await pythonPath();
        const model = join(await bb.storage.experimental_directory(), keywordModel);
        if (!(await access(python).then(() => true, () => false)) ||
            !(await access(model).then(() => true, () => false))) {
          phase = "runtime missing";
          await delay(2_000, undefined, { signal }).catch(() => {});
          continue;
        }
        if (signal.aborted) continue;

        const child = spawn(python, [
          await pluginFile("listener.py"), config.microphone,
          model, await pluginFile("wake-keywords.txt"),
          "--threshold", String(config.threshold),
        ], {
          signal,
          stdio: ["ignore", "pipe", "pipe"],
          env: { ...process.env, PULSE_SERVER: "unix:" + join(runtimeDirectory(), "pulse", "native") },
        });
        child.stderr.setEncoding("utf8");
        child.stderr.on("data", data => bb.log.warn(String(data).trim().slice(0, 400)));
        const events = createInterface({ input: child.stdout });
        events.on("line", event => {
          if (signal.aborted) return;
          if (event === "ready") phase = "listening";
          if (event === "wake") {
            if (session) return;
            bb.log.info(`Wake word detected: ${wakePhrase}`);
            void offer(hostId, config["speech-pause-ms"], config["idle-timeout-ms"], signal).catch(error => {
              if (!signal.aborted) {
                bb.log.warn("wake-bb could not open the desktop: " + String(error));
                finish();
              }
            });
          }
        });
        try {
          await new Promise<void>(resolve => {
            child.on("error", error => { if (!signal.aborted) bb.log.warn(String(error)); });
            child.once("close", () => resolve());
          });
        } finally {
          events.close();
          if (!session?.call || stop.aborted) finish();
        }
        if (!signal.aborted) {
          phase = "audio unavailable";
          await delay(3_000, undefined, { signal }).catch(() => {});
        }
      }
    },
  });
}
