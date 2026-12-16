import type { BbNavigate } from "@get-bb/plugin-sdk/app";
import { toast } from "sonner";
import type { Action, Activity, Receipt, Wake } from "../protocol";
import { post } from "./api";
import { startHandsfree } from "./realtime";

function visibleButton(selector: string) {
  return [...document.querySelectorAll<HTMLButtonElement>(selector)].find(control =>
    control.checkVisibility({ visibilityProperty: true, opacityProperty: true }) &&
    !control.closest("[inert], [aria-hidden=true]"));
}

function findHandsfree(): { live: true } | { live: false; start: HTMLButtonElement } | undefined {
  const stop = visibleButton('button[aria-label="Stop Aide voice session"], button[aria-label="Stop Aide voice agent"]');
  const start = visibleButton('button[aria-label="Start Aide voice agent"]:enabled');
  if (stop || start?.classList.contains("animate-pulse")) return { live: true };
  return start && start.getAttribute("aria-disabled") !== "true" ? { live: false, start } : undefined;
}

async function waitForControl(signal: AbortSignal, timeoutMs: number) {
  const deadline = performance.now() + timeoutMs;
  while (!signal.aborted && performance.now() < deadline) {
    const found = findHandsfree();
    if (found) return found;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  return undefined;
}

async function receipt(wake: Wake, action: Action, fields: {
  client?: string;
  windowFocused?: boolean;
} = {}): Promise<Receipt | undefined> {
  const response = await post("/session", { id: wake.id, hostId: wake.hostId, action, ...fields },
    AbortSignal.timeout(4_000));
  if (response.status >= 500) throw new Error("Call status temporarily unavailable");
  return response.ok ? response.json() : undefined;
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

export async function wake(hostId: string, navigate: BbNavigate, signal: AbortSignal, playCue: () => void) {
  if (findHandsfree()?.live || signal.aborted) return;
  playCue();
  const response = await post("/wake", { hostId }, AbortSignal.any([signal, AbortSignal.timeout(5_000)]));
  if (!response.ok) return;
  const event: Wake = await response.json();
  let handsfree = await waitForControl(signal, 700);
  if (!handsfree && !signal.aborted) {
    navigate.toCompose();
    handsfree = await waitForControl(signal, 3_000);
  }
  if (signal.aborted) {
    await receipt(event, "control-unavailable");
    return;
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
    void receipt(event, action).catch(error => console.warn("hey-bb activity:", error));
  };
  const call = startHandsfree(handsfree.start, {
    ...event,
    report,
  });
  try {
    await waitForCall(event, call);
  } finally {
    call.dispose();
  }
}
