import { randomUUID } from "node:crypto";
import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { z } from "zod";
import { actions, startupMs, type Activity, type StopReason, type Wake } from "../protocol";
import { readHandsfreeCall, stopHandsfree, type HandsfreeCall } from "./handsfree";

const leaseMs = 60_000;
type Session = { wake: Wake; expiresAt: number; call?: HandsfreeCall };
const receipt = z.object({
  id: z.string(), hostId: z.string(),
  action: z.enum(actions),
  client: z.string().regex(/^[\w-]{6,100}$/).optional(),
  windowFocused: z.boolean().optional(),
});

const stopMessages: Record<StopReason, string> = {
  "initial-silence": "stop requested after initial silence",
  "follow-up-silence": "stop requested after follow-up silence",
  "spoken-farewell": "stop requested after a spoken farewell",
};

function isStop(action: string): action is StopReason {
  return Object.hasOwn(stopMessages, action);
}

function logActivity(bb: BbPluginApi, wake: Wake, activity: Activity) {
  const messages: Record<Activity, string> = {
    "speech-pause-applied": "speech pause set to " + wake.speechPauseMs + " ms",
    "speech-pause-unavailable": "speech pause update was not confirmed",
    "farewell-enabled": "contextual hangup available",
    "farewell-unavailable": "contextual hangup setup failed",
    "reply-finished": "reply finished, waiting " + wake.idleTimeoutMs + " ms for a follow-up",
    "follow-up-detected": "follow-up detected, continuing the call",
  };
  const message = "Handsfree: " + messages[activity];
  if (activity === "speech-pause-unavailable") bb.log.warn(message);
  else bb.log.info(message);
}

type Options = {
  phrase: string;
  getWake: (hostId: string) => Promise<Omit<Wake, "id" | "hostId"> | undefined>;
  updating: () => boolean;
};

export function registerCalls(bb: BbPluginApi, options: Options) {
  let session: Session | undefined;
  let expiration: ReturnType<typeof setTimeout> | undefined;

  function finish() {
    clearTimeout(expiration);
    session = undefined;
  }
  bb.onDispose(finish);

  function renew(target: Session, milliseconds: number) {
    clearTimeout(expiration);
    target.expiresAt = Date.now() + milliseconds;
    expiration = setTimeout(() => {
      if (session !== target) return;
      const nonce = target.call?.nonce;
      finish();
      if (nonce) void stopHandsfree(bb, nonce).catch(() => bb.log.warn("Handsfree: could not stop an expired call"));
    }, milliseconds);
  }

  bb.http.route("POST", "/wake", async context => {
    const body = await context.req.json().catch(() => null);
    const hostId = body?.hostId;
    const timings = typeof hostId === "string" && hostId ? await options.getWake(hostId) : undefined;
    if (!timings || session || options.updating()) return context.text("Wake unavailable", 409);
    const wake: Wake = { id: randomUUID(), hostId, ...timings };
    session = { wake, expiresAt: 0 };
    renew(session, startupMs);
    bb.log.info("Wake word detected: " + options.phrase);
    return context.json(wake);
  });

  bb.http.route("POST", "/session", async context => {
    const body = receipt.safeParse(await context.req.json().catch(() => null));
    if (!body.success) return context.text("Invalid call event", 400);
    const { id, hostId, action, client, windowFocused } = body.data;
    const target = session;
    if (!target || id !== target.wake.id || hostId !== target.wake.hostId || Date.now() >= target.expiresAt) {
      return context.text("Wake event expired", 409);
    }
    if (action === "already-connected" || action === "control-unavailable") {
      if (target.call?.nonce) return context.text("Call already attached", 409);
      bb.log.info("Handsfree: " + action.replaceAll("-", " "));
      finish();
      return context.json({ ok: true });
    }
    if (action === "starting") {
      if (!client || target.call) return context.text("Invalid call start", 409);
      target.call = { client, requestedAt: Date.now() };
      renew(target, leaseMs);
      bb.log.info("Handsfree: start requested" + (windowFocused === false ? " in background window" : ""));
      return context.json({ ok: true });
    }
    const call = target.call;
    if (!call) return context.text("Call has not started", 409);
    if (action === "channel-closed") {
      finish();
      return context.json({ active: false });
    }
    if (action === "keep-alive") {
      // Handsfree's event RPC returns the full conversation. Once matched,
      // the open Realtime channel is enough to renew the lease.
      if (!call.connected) return context.text("Call not attached", 409);
      renew(target, leaseMs);
      return context.json({ active: true, connected: true });
    }
    if (action !== "observe" && !isStop(action)) {
      logActivity(bb, target.wake, action);
      return context.json({ ok: true });
    }
    if (action === "spoken-farewell" && !target.wake.confirmFarewell) return context.text("Spoken farewells disabled", 409);

    renew(target, leaseMs);
    if (!call.connected || action === "observe") {
      const state = await readHandsfreeCall(bb, call);
      if (session !== target) return context.text("Wake event expired", 409);
      if (state.stopped || (!state.live && Date.now() - call.requestedAt >= startupMs)) {
        finish();
        return context.json({ active: false });
      }
      if (state.live && call.nonce && !call.connected) {
        bb.log.info("Handsfree: connected");
        call.connected = true;
      }
    }
    // The nonce identifies only this call, even if Handsfree has since closed it.
    if (call.connected && call.nonce && action !== "observe") {
      await stopHandsfree(bb, call.nonce);
      bb.log.info("Handsfree: " + stopMessages[action]);
      if (session === target) finish();
      return context.json({ active: false });
    }
    return context.json({ active: true, connected: Boolean(call.connected) });
  });

  return () => session?.call ? "handsfree" : session ? "starting" : "idle";
}
