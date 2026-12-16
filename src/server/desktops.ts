import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { z } from "zod";
import { phases, type Phase } from "../protocol";
import { listeningOn, type Settings } from "./settings";

const desktopReport = z.object({
  id: z.string(),
  hostId: z.string().regex(/^[\w-]{6,100}$/),
  platform: z.enum(["Linux", "Windows", "macOS", "other"]),
  mediaDevices: z.boolean(),
  webAudio: z.boolean(),
  webAssembly: z.boolean(),
  locks: z.boolean(),
  webRTC: z.boolean(),
});
type Devices = Map<string, Omit<z.infer<typeof desktopReport>, "id">>;
const listenerPhase = z.enum(phases);

export function registerDesktops(bb: BbPluginApi, settings: Settings) {
  const requests = new Map<string, Devices>();
  let listener: { hostId: string; phase: Phase; seenAt: number } | undefined;

  bb.http.route("POST", "/desktops", async context => {
    const report = desktopReport.safeParse(await context.req.json().catch(() => null));
    if (!report.success) return context.text("Unknown desktop request", 400);
    const { id, ...device } = report.data;
    const request = requests.get(id);
    if (!request) return context.text("Unknown desktop request", 400);
    request.set(device.hostId, device);
    return context.json({ ok: true });
  });

  bb.http.route("POST", "/listener", async context => {
    const body = await context.req.json().catch(() => null);
    const config = await settings.get();
    if (!listeningOn(config, body?.hostId)) return context.text("Listening is disabled on this desktop", 409);
    const phase = listenerPhase.safeParse(body.phase);
    if (!phase.success) return context.text("Unknown listener state", 400);
    if (listener?.phase !== phase.data) bb.log.info("Desktop listener: " + phase.data);
    listener = { hostId: config["desktop-host-id"], phase: phase.data, seenAt: Date.now() };
    return context.json({ ok: true });
  });

  async function devices() {
    const id = randomUUID();
    const replies: Devices = new Map();
    requests.set(id, replies);
    try {
      bb.realtime.publish("desktops", { id });
      await delay(5_000);
      const selected = (await settings.get())["desktop-host-id"];
      return [...replies.values()].map(device => ({ ...device, selected: device.hostId === selected }));
    } finally {
      requests.delete(id);
    }
  }

  function phase(enabled: boolean, hostId: string) {
    if (!enabled) return "disabled";
    if (!hostId) return "choose desktop";
    if (listener?.hostId === hostId && Date.now() - listener.seenAt < 65_000) return listener.phase;
    return "waiting for desktop";
  }

  return { devices, phase };
}
