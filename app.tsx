import { useRef } from "react";
import { definePluginApp, useBbNavigate, useRealtime } from "@get-bb/plugin-sdk/app";
import { toast } from "sonner";
import { startHandsfree } from "./handsfree-realtime";

const api = "/api/v1/plugins/wake-bb/http";

type Wake = { id: string; hostId: string; expiresAt: number; speechPauseMs: number; idleTimeoutMs: number };
type Action = "claim" | "starting" | "already-connected" | "control-unavailable" | "speech-pause-applied" |
  "speech-pause-unavailable" | "ready-sound-played" | "reply-finished" | "follow-up-detected" |
  "observe" | "initial-silence" | "follow-up-silence";
type Receipt = { ok?: true; active?: boolean };

function isWake(value: unknown): value is Wake {
  if (!value || typeof value !== "object") return false;
  const wake = value as Partial<Wake>;
  return typeof wake.id === "string" && typeof wake.hostId === "string" &&
    typeof wake.expiresAt === "number" && Date.now() < wake.expiresAt &&
    typeof wake.speechPauseMs === "number" && typeof wake.idleTimeoutMs === "number";
}

function visibleControl<T extends HTMLElement>(selector: string) {
  return [...document.querySelectorAll<T>(selector)].find(control =>
    control.checkVisibility({ visibilityProperty: true, opacityProperty: true }) &&
    !control.closest("[inert], [aria-hidden=true]"));
}

function findHandsfree() {
  const stop = visibleControl<HTMLButtonElement>('button[aria-label="Stop Aide voice session"]');
  const start = visibleControl<HTMLButtonElement>('button[aria-label="Start Aide voice agent"]:enabled');
  if (stop || start?.classList.contains("animate-pulse")) return { live: true };
  if (start && start.getAttribute("aria-disabled") !== "true") return { live: false, start };
}

async function waitFor<T>(read: () => T | undefined, deadline: number) {
  while (Date.now() < deadline) {
    const found = read();
    if (found) return found;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
}

async function receipt(wake: Wake, action: Action, fields: {
  client?: string;
  windowFocused?: boolean;
} = {}) {
  const response = await fetch(api + "/session", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id: wake.id, hostId: wake.hostId, action, ...fields }),
    signal: AbortSignal.timeout(2_000),
  });
  if (response.ok) return await response.json() as Receipt;
}

function playReadySound() {
  const sound = new Audio(api + "/ready-chime.wav");
  return new Promise<boolean>(resolve => {
    const timer = window.setTimeout(() => finish(false), 2_500);
    function finish(played: boolean) {
      window.clearTimeout(timer);
      sound.onended = null;
      sound.onerror = null;
      if (!played) sound.pause();
      resolve(played);
    }
    sound.onended = () => finish(true);
    sound.onerror = () => finish(false);
    void sound.play().catch(() => finish(false));
  });
}

async function waitForCall(wake: Wake, call: ReturnType<typeof startHandsfree>) {
  for (;;) {
    const status = await receipt(wake, call.idleReason() ?? "observe");
    if (!status?.active) return;
    await new Promise(resolve => setTimeout(resolve, 400));
  }
}

function HandsfreeReceiver() {
  const navigate = useBbNavigate();
  const handling = useRef(false);

  useRealtime("wake", event => {
    if (!isWake(event) || handling.current) return;
    handling.current = true;

    void (async () => {
      const desktop = (window as Window & {
        bbDesktop?: { browser?: { getTarget?: () => Promise<{ hostId: string } | null> } };
      }).bbDesktop;
      const target = await desktop?.browser?.getTarget?.();
      if (target?.hostId !== event.hostId || !await receipt(event, "claim")) return;

      let handsfree = await waitFor(findHandsfree, Math.min(event.expiresAt, Date.now() + 700));
      if (!handsfree) {
        navigate.toCompose();
        handsfree = await waitFor(findHandsfree, Math.min(event.expiresAt, Date.now() + 3_000));
      }
      if (handsfree?.live) {
        await receipt(event, "already-connected");
        return;
      }
      const client = localStorage.getItem("bb-handsfree:client-id");
      if (!handsfree?.start || !client || !await receipt(event, "starting", {
        client,
        windowFocused: document.hasFocus(),
      })) {
        await receipt(event, "control-unavailable");
        toast.error("Handsfreeを起動できませんでした。");
        return;
      }
      handsfree = findHandsfree();
      if (handsfree?.live) {
        await receipt(event, "already-connected");
        return;
      }
      if (!handsfree?.start) {
        await receipt(event, "control-unavailable");
        return;
      }
      const report = (action: Action) => {
        void receipt(event, action).catch(error => console.warn("wake-bb activity:", error));
      };
      const call = startHandsfree(handsfree.start, {
        speechPauseMs: event.speechPauseMs,
        idleTimeoutMs: event.idleTimeoutMs,
        async onReady() {
          if (await playReadySound()) report("ready-sound-played");
        },
        onSpeechPause: applied => report(applied ? "speech-pause-applied" : "speech-pause-unavailable"),
        onReplyFinished: () => report("reply-finished"),
        onFollowUp: () => report("follow-up-detected"),
      });
      try {
        await waitForCall(event, call);
      } finally {
        call.dispose();
      }
    })().catch(error => {
      console.warn("wake-bb → Handsfree:", error);
    }).finally(() => { handling.current = false; });
  });
  return null;
}

export default definePluginApp(app => {
  app.slots.experimental_appOverlay({ id: "handsfree-receiver", component: HandsfreeReceiver });
});
