import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { z } from "zod";

export type HandsfreeCall = {
  client: string;
  requestedAt: number;
  nonce?: string;
  connected?: boolean;
};

const eventList = z.object({
  events: z.array(z.object({ kind: z.string(), payload: z.string() })),
});
const sessionList = z.object({
  sessions: z.array(z.object({
    id: z.string(),
    startedAt: z.number(),
    ended: z.boolean(),
    device: z.object({ runtime: z.string() }).nullable(),
  })),
});

async function listSessions(bb: BbPluginApi) {
  const { sessions } = await bb.sdk.plugins.callRpc({
    pluginId: "handsfree", method: "listSessions", input: null, outputSchema: sessionList,
  });
  return sessions;
}

export async function handsfreeBusy(bb: BbPluginApi) {
  const { plugins } = await bb.sdk.plugins.list();
  const companion = plugins.find(plugin => plugin.id === "handsfree");
  if (!companion?.enabled) return false;
  return companion.status !== "running" || (await listSessions(bb)).some(session => !session.ended);
}

async function readEvents(bb: BbPluginApi, sessionId: string) {
  const result = await bb.sdk.plugins.callRpc({
    pluginId: "handsfree",
    method: "getSessionEvents",
    input: { sessionId },
    outputSchema: eventList,
  });
  return result.events;
}

export async function readHandsfreeCall(bb: BbPluginApi, call: HandsfreeCall) {
  let events: z.infer<typeof eventList>["events"];
  if (call.nonce) {
    events = await readEvents(bb, call.nonce);
  } else {
    const sessions = await listSessions(bb);
    events = [];
    for (const candidate of [...sessions].reverse()) {
      if (candidate.startedAt < call.requestedAt || candidate.device?.runtime !== "electron") continue;
      const recent = await readEvents(bb, candidate.id);
      const start = recent.find(event => event.kind === "session.started");
      if (!start) continue;
      try {
        if (JSON.parse(start.payload)?._id?.client !== call.client) continue;
      } catch {
        continue;
      }
      call.nonce = candidate.id;
      events = recent;
      break;
    }
  }

  const live = events.some(event => event.kind === "session.live");
  const stopped = events.some(event => event.kind === "session.stopped");
  return { live, stopped };
}

export async function stopHandsfree(bb: BbPluginApi, nonce: string) {
  await bb.sdk.plugins.callRpc({
    pluginId: "handsfree",
    method: "sendVoiceCommand",
    input: { nonce, action: "stop" },
    outputSchema: z.object({ ok: z.literal(true) }),
  });
}

export function registerCompanion(bb: BbPluginApi) {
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
}
