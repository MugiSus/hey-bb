import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { z } from "zod";
import { phases } from "./src/protocol";
import { registerAssets } from "./src/server/assets";
import { registerCalls } from "./src/server/calls";
import { registerCompanion } from "./src/server/handsfree";
import { registerUpdates } from "./src/server/updates";

const desktopInfo = z.object({
  hostId: z.string().regex(/^[\w-]{6,100}$/),
  platform: z.enum(["Linux", "Windows", "macOS", "other"]),
  mediaDevices: z.boolean(),
  webAudio: z.boolean(),
  webAssembly: z.boolean(),
  locks: z.boolean(),
  webRTC: z.boolean(),
});

export default async function activate(bb: BbPluginApi) {
  const assets = await registerAssets(bb, import.meta.url);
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
      description: `Lower values make ${assets.phrase} easier to trigger.`,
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
    "confirm-farewell": {
      type: "boolean", label: "Hang up on goodbye", default: true,
      description: "End a wake-started call when you say goodbye.",
    },
    "auto-update": {
      type: "boolean", label: "Automatically install patch releases", default: false,
      description: "For official Git version ranges only. BB installs compatible updates while idle. Updates run with full plugin access.",
    },
  });

  const promptSchema = z.object({ inherit: z.boolean(), text: z.string().max(20_000) })
    .refine(value => value.inherit || value.text.trim().length > 0);
  const readPrompt = async () =>
    await bb.storage.kv.get<z.infer<typeof promptSchema>>("wake-prompt") ?? { inherit: true, text: "" };
  bb.http.route("GET", "/prompt", async context => context.json(await readPrompt(), 200, { "Cache-Control": "no-store" }));
  bb.http.route("POST", "/prompt", async context => {
    const result = promptSchema.safeParse(await context.req.json().catch(() => null));
    if (!result.success) return context.text("Enter a prompt of up to 20,000 characters.", 400);
    await bb.storage.kv.set("wake-prompt", result.data);
    return context.json({ ok: true });
  });

  let listener: { hostId: string; phase: string; seenAt: number } | undefined;
  registerCompanion(bb);
  const callState = registerCalls(bb, {
    phrase: assets.phrase,
    async getWake(hostId) {
      const config = await settings.get();
      if (!config.enabled || config["desktop-host-id"] !== hostId) return;
      const prompt = await readPrompt();
      return {
        ...(prompt.inherit ? {} : { instructions: prompt.text }),
        speechPauseMs: config["speech-pause-ms"],
        idleTimeoutMs: config["idle-timeout-ms"],
        confirmFarewell: config["confirm-farewell"],
      };
    },
    updating: () => updates.applying(),
  });
  const updates = registerUpdates(bb, async () => (await settings.get())["auto-update"], () => callState() !== "idle");

  const requests = new Map<string, Map<string, z.infer<typeof desktopInfo>>>();
  bb.http.route("POST", "/desktops", async context => {
    const body = await context.req.json().catch(() => null);
    const request = requests.get(body?.id);
    const info = desktopInfo.safeParse(body);
    if (!request || !info.success) return context.text("Unknown desktop request", 400);
    request.set(info.data.hostId, info.data);
    return context.json({ ok: true });
  });

  bb.http.route("POST", "/listener", async context => {
    const body = await context.req.json().catch(() => null);
    const config = await settings.get();
    if (!config.enabled || !config["desktop-host-id"] || body?.hostId !== config["desktop-host-id"]) {
      return context.text("Listening is disabled on this desktop", 409);
    }
    if (!phases.includes(body.phase)) {
      return context.text("Unknown listener state", 400);
    }
    if (listener?.phase !== body.phase) bb.log.info("Desktop listener: " + body.phase);
    listener = { hostId: body.hostId, phase: body.phase, seenAt: Date.now() };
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
            phase, enabled: values.enabled, phrase: assets.phrase, threshold: values.threshold,
            "desktop-host-id": values["desktop-host-id"],
            "speech-pause-ms": values["speech-pause-ms"],
            "idle-timeout-ms": values["idle-timeout-ms"],
            "confirm-farewell": values["confirm-farewell"], session: callState(),
          }),
        };
      }
      if (args.length !== 1 || args[0] !== "prepare") {
        return { exitCode: 1, stderr: "Usage: bb wake-bb status | devices | prepare | updates" };
      }
      await assets.verify();
      return { exitCode: 0, stdout: "wake-bb runtime and model files are ready" };
    },
  });
}
