import type { BbNavigate } from "@get-bb/plugin-sdk/app";
import { toast } from "sonner";
import type { Action, Activity, Receipt, Wake } from "../protocol";
import { api, post } from "./api";
import { startHandsfree } from "./realtime";

function visibleControl<T extends HTMLElement>(selector: string) {
  return [...document.querySelectorAll<T>(selector)].find(control =>
    control.checkVisibility({ visibilityProperty: true, opacityProperty: true }) &&
    !control.closest("[inert], [aria-hidden=true]"));
}

function findHandsfree() {
  const stop = visibleControl<HTMLButtonElement>('button[aria-label="Stop Aide voice session"], button[aria-label="Stop Aide voice agent"]');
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
  const response = await post("/session", { id: wake.id, hostId: wake.hostId, action, ...fields },
    AbortSignal.timeout(4_000));
  if (response.status >= 500) throw new Error("Call status temporarily unavailable");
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
  // Only poll the local timer frequently. Once attached, renew the server
  // lease every few seconds and report a stop decision immediately.
  let nextCheck = 0;
  let failures = 0;
  let connected = false;
  for (;;) {
    const reason = call.stopReason();
    const closed = call.channelState === "closed";
    if (reason || closed || performance.now() >= nextCheck) {
      try {
        const check = connected && call.channelState === "open" ? "keep-alive" : "observe";
        const status = await receipt(wake, closed ? "channel-closed" : reason ?? check);
        if (!status?.active) return;
        connected = Boolean(status.connected);
        nextCheck = performance.now() + (connected ? 4_000 : 400);
        failures = 0;
      } catch (error) {
        if (++failures >= 3) throw error;
        nextCheck = performance.now() + 800;
      }
    }
    await new Promise(resolve => setTimeout(resolve, 200));
  }
}

export async function wake(hostId: string, navigate: BbNavigate, signal: AbortSignal) {
  if (findHandsfree()?.live || signal.aborted) return;
  const response = await post("/wake", { hostId }, AbortSignal.any([signal, AbortSignal.timeout(5_000)]));
  if (!response.ok) return;
  const event: Wake = await response.json();
  let handsfree = await waitFor(findHandsfree, Date.now() + 700);
  if (!handsfree && !signal.aborted) {
    navigate.toCompose();
    handsfree = await waitFor(findHandsfree, Date.now() + 3_000);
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
    toast.error("Open a full-size BB composer and check Handsfree settings.");
    return;
  }
  handsfree = findHandsfree();
  if (handsfree?.live) {
    await receipt(event, "already-connected");
    return;
  }
  if (signal.aborted || !handsfree?.start) {
    await receipt(event, "control-unavailable");
    return;
  }
  const report = (action: Activity) => {
    void receipt(event, action).catch(error => console.warn("wake-bb activity:", error));
  };
  const call = startHandsfree(handsfree.start, {
    ...event,
    report,
    async onReady() {
      if (await playReadySound()) report("ready-sound-played");
    },
  });
  try {
    await waitForCall(event, call);
  } finally {
    call.dispose();
  }
}
