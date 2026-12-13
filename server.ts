import { createHash, randomUUID } from "node:crypto";
import { access, readFile, readdir } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { z } from "zod";
import { readHandsfreeCall, stopHandsfree, type HandsfreeCall } from "./handsfree";
import { registerUpdates } from "./updates";

const openWindowTimeout = 15_000;
const callLeaseTime = 60_000;
const wakePhrase = "hey bb";
const desktopInfo = z.object({
  hostId: z.string().regex(/^[\w-]{6,100}$/),
  platform: z.enum(["Linux", "Windows", "macOS", "other"]),
  mediaDevices: z.boolean(),
  webAudio: z.boolean(),
  webAssembly: z.boolean(),
  locks: z.boolean(),
  webRTC: z.boolean(),
});
const modelChecksums: Record<string, string> = {
  "encoder.onnx": "1e721676515bcd42a186979733981213c66c80db680e1cc582dfedf3be76e678",
  "decoder.onnx": "e40ff43297abe815e8898494c17e71bba2152d9d40fa3eb803f75d0f7533329a",
  "joiner.onnx": "eae9da0c7e1e6c6a3f4cc42d167899c388f6c6701b94cb96320e4f55df79624c",
  "tokens.txt": "fd2ded4050a55d2b1578870ba8697d02371980217806b7558bd0a5cc60f3ba53",
};

type Session = {
  id: string;
  hostId: string;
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

async function readAsset(name: string, path: string) {
  const data = await readFile(path);
  const expected = name.startsWith("model/") ? modelChecksums[name.slice(6)] : undefined;
  if (!data.length || (expected && createHash("sha256").update(data).digest("hex") !== expected)) {
    throw new Error("Invalid wake-bb file " + name);
  }
  return new Uint8Array(data);
}

// Register only the files the desktop needs. The pinned ESM entry imports one
// hashed sibling and locates prebuilt/kws.wasm relative to its own URL.
async function registerAssets(bb: BbPluginApi) {
  const root = dirname(await pluginFile("wake-keywords.txt"));
  const dist = dirname(createRequire(import.meta.url).resolve("@sherpaw/kws/core"));
  const runtime = (await readdir(dist)).find(name => /^wasm-[\w-]+\.js$/.test(name));
  if (!runtime) throw new Error("Missing @sherpaw/kws runtime");
  const files = new Map<string, string>();
  function asset(path: string, source: string, type: string) {
    files.set(path, source);
    bb.http.route("GET", "/" + path, async () => {
      return new Response(await readAsset(path, source), {
        headers: { "Content-Type": type, "Cache-Control": "private, no-cache" },
      });
    });
  }
  asset("ready-chime.wav", join(root, "ready-chime.wav"), "audio/wav");
  asset("wake-keywords.txt", join(root, "wake-keywords.txt"), "text/plain; charset=utf-8");
  for (const name of ["detector.js", "microphone.js"]) asset(name, join(root, name), "text/javascript");
  for (const name of ["core.js", runtime]) asset("kws/" + name, join(dist, name), "text/javascript");
  asset("kws/prebuilt/kws.wasm", join(dist, "prebuilt", "kws.wasm"), "application/wasm");
  for (const name of Object.keys(modelChecksums)) {
    asset("model/" + name, join(root, "model", name), "application/octet-stream");
  }
  return files;
}

export default async function activate(bb: BbPluginApi) {
  const assets = await registerAssets(bb);
  const settings = bb.settings.define({
    enabled: {
      type: "boolean", label: "Listen for the wake word", default: false,
      description: "For first use, choose Listen on this desktop under Voice activation.",
    },
    "desktop-host-id": {
      type: "string", label: "Desktop ID", default: "",
      description: "Set automatically when you choose this desktop below.",
    },
    microphone: {
      type: "string", label: "Microphone", default: "",
      description: "Leave blank for the system default, or enter the device name shown by this desktop.",
    },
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
    "auto-update": {
      type: "boolean", label: "Automatically install patch releases", default: false,
      description: "For official Git version ranges only. BB installs compatible updates while idle. Updates run with full plugin access.",
    },
  });

  let listener: { hostId: string; phase: string; seenAt: number } | undefined;
  let session: Session | undefined;
  let expiration: ReturnType<typeof setTimeout> | undefined;
  const updates = registerUpdates(bb, async () => (await settings.get())["auto-update"], () => Boolean(session));
  bb.onDispose(() => clearTimeout(expiration));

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

  const requests = new Map<string, Map<string, z.infer<typeof desktopInfo>>>();
  bb.http.route("POST", "/desktops", async context => {
    const body = await context.req.json().catch(() => null);
    const request = requests.get(body?.id);
    const info = desktopInfo.safeParse(body);
    if (!request || !info.success) return context.text("Unknown desktop request", 400);
    request.set(info.data.hostId, info.data);
    return context.json({ ok: true });
  });

  bb.http.route("GET", "/companion", async context => {
    const { plugins } = await bb.sdk.plugins.list();
    const companion = plugins.find(plugin => plugin.id === "handsfree");
    if (!companion) return context.json({ state: "absent" });
    if (!companion.enabled) return context.json({ state: "disabled" });
    if (companion.status !== "running") return context.json({ state: "unavailable" });
    const config = await bb.sdk.plugins.callRpc({
      pluginId: "handsfree", method: "getConfig", input: null,
      outputSchema: z.object({ model: z.string() }),
    });
    if (!config.model.startsWith("gpt-realtime")) return context.json({ state: "model" });
    const auth = await bb.sdk.plugins.callRpc({
      pluginId: "handsfree", method: "getCredentialStatus", input: null,
      outputSchema: z.object({ effective: z.string() }),
    });
    return context.json({ state: auth.effective === "none" ? "sign-in" : "ready" });
  });

  bb.http.route("POST", "/listener", async context => {
    const body = await context.req.json().catch(() => null);
    const config = await settings.get();
    if (!config.enabled || !config["desktop-host-id"] || body?.hostId !== config["desktop-host-id"]) {
      return context.text("Listening is disabled on this desktop", 409);
    }
    if (!["starting", "listening", "paused", "blocked", "unavailable", "needs-handsfree"].includes(body.phase)) {
      return context.text("Unknown listener state", 400);
    }
    if (listener?.phase !== body.phase) bb.log.info("Desktop listener: " + body.phase);
    listener = { hostId: body.hostId, phase: body.phase, seenAt: Date.now() };
    return context.json({ ok: true });
  });

  bb.http.route("POST", "/wake", async context => {
    const body = await context.req.json().catch(() => null);
    const config = await settings.get();
    if (session || updates.applying() || !config.enabled || !config["desktop-host-id"] || body?.hostId !== config["desktop-host-id"]) {
      return context.text("Wake event is no longer available", 409);
    }
    const target: Session = {
      id: randomUUID(), hostId: body.hostId, expiresAt: Date.now() + openWindowTimeout,
      speechPauseMs: config["speech-pause-ms"], idleTimeoutMs: config["idle-timeout-ms"],
    };
    session = target;
    expiration = setTimeout(() => finish(target), openWindowTimeout);
    bb.log.info("Wake word detected: " + wakePhrase);
    return context.json(target);
  });

  bb.http.route("POST", "/session", async context => {
    const body = await context.req.json().catch(() => null);
    const target = session;
    if (!target || body?.id !== target.id || body?.hostId !== target.hostId || Date.now() >= target.expiresAt) {
      return context.text("This wake event is no longer active", 409);
    }
    if (body.action === "starting" && !target.call &&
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
    summary: "Inspect wake detection, desktop capabilities and bundled files",
    async run(args) {
      if (args.length === 1 && args[0] === "updates") {
        return { exitCode: 0, stdout: JSON.stringify(await updates.status()) };
      }
      if (args.length === 1 && args[0] === "devices") {
        const id = randomUUID();
        const devices = new Map<string, z.infer<typeof desktopInfo>>();
        requests.set(id, devices);
        try {
          bb.realtime.publish("desktops", { id });
          await delay(5_000);
          const selected = (await settings.get())["desktop-host-id"];
          return { exitCode: 0, stdout: JSON.stringify([...devices.values()].map(device => ({
            ...device, selected: device.hostId === selected,
          }))) };
        } finally {
          requests.delete(id);
        }
      }
      if (args.length === 1 && args[0] === "status") {
        const values = await settings.get();
        const phase = !values.enabled ? "disabled" : !values["desktop-host-id"] ? "choose desktop" :
          listener?.hostId === values["desktop-host-id"] && Date.now() - listener.seenAt < 65_000
            ? listener.phase : "waiting for desktop";
        return {
          exitCode: 0,
          stdout: JSON.stringify({
            phase, enabled: values.enabled, phrase: wakePhrase, threshold: values.threshold,
            "desktop-host-id": values["desktop-host-id"],
            "speech-pause-ms": values["speech-pause-ms"],
            "idle-timeout-ms": values["idle-timeout-ms"],
            session: session?.call ? "handsfree" : session ? "starting" : "idle",
          }),
        };
      }
      if (args.length !== 1 || args[0] !== "prepare") {
        return { exitCode: 1, stderr: "Usage: bb wake-bb status | devices | prepare | updates" };
      }
      for (const [name, path] of assets) await readAsset(name, path);
      return { exitCode: 0, stdout: "wake-bb runtime and model files are ready" };
    },
  });
}
