import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { z } from "zod";

export type HandsfreeCall = {
  client: string;
  requestedAt: number;
  nonce?: string;
  connected?: boolean;
};

const eventList = z.object({
  events: z.array(z.object({ id: z.number(), ts: z.number(), kind: z.string(), payload: z.string() })),
});
const sessionList = z.object({
  sessions: z.array(z.object({
    id: z.string(),
    startedAt: z.number(),
    device: z.object({ runtime: z.string() }).nullable(),
  })),
});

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
    const { sessions } = await bb.sdk.plugins.callRpc({
      pluginId: "handsfree",
      method: "listSessions",
      input: null,
      outputSchema: sessionList,
    });
    events = [];
    for (const candidate of [...sessions].reverse()) {
      if (candidate.startedAt < call.requestedAt || candidate.device?.runtime !== "electron") continue;
      const recent = await readEvents(bb, candidate.id);
      const start = recent.find(event => event.kind === "session.started");
      if (!start || JSON.parse(start.payload)._id?.client !== call.client) continue;
      call.nonce = candidate.id;
      events = recent;
      break;
    }
  }

  const live = events.find(event => event.kind === "session.live");
  const stopped = events.some(event => event.kind === "session.stopped");
  return { liveAt: live?.ts, stopped };
}

export async function stopHandsfree(bb: BbPluginApi, nonce: string) {
  await bb.sdk.plugins.callRpc({
    pluginId: "handsfree",
    method: "sendVoiceCommand",
    input: { nonce, action: "stop" },
    outputSchema: z.object({ ok: z.literal(true) }),
  });
}
