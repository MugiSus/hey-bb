import { useEffect, useRef, useState } from "react";
import { definePluginApp, useBbNavigate, useRealtime, useSettings, type BbNavigate } from "@get-bb/plugin-sdk/app";
import { toast } from "sonner";
import { startHandsfree } from "./handsfree-realtime";

import { api, desktopFeatures, listen, reportPhase, type Phase } from "./listener";
import { checkHandsfree, DesktopSetup, ReleaseSettings, useDesktop } from "./setup";

type Wake = { id: string; hostId: string; expiresAt: number; speechPauseMs: number; idleTimeoutMs: number };
type Action = "starting" | "already-connected" | "control-unavailable" | "speech-pause-applied" |
  "speech-pause-unavailable" | "ready-sound-played" | "reply-finished" | "follow-up-detected" |
  "observe" | "initial-silence" | "follow-up-silence";
type Receipt = { ok?: true; active?: boolean };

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

async function wake(hostId: string, navigate: BbNavigate, signal: AbortSignal) {
  if (findHandsfree()?.live || signal.aborted) return;
  const response = await fetch(api + "/wake", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ hostId }),
    signal: AbortSignal.any([signal, AbortSignal.timeout(5_000)]),
  });
  if (!response.ok) return;
  const event: Wake = await response.json();
  let handsfree = await waitFor(findHandsfree, Date.now() + 700);
  if (!handsfree) {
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
}

function HandsfreeReceiver() {
  const navigate = useBbNavigate();
  const current = useRef(navigate);
  current.current = navigate;
  const hostId = useDesktop();
  const { values } = useSettings();
  const selected = values?.["desktop-host-id"];
  const enabled = values?.enabled;
  const microphone = String(values?.microphone ?? "").trim();
  const threshold = Number(values?.threshold ?? 0.1);
  const [retry, setRetry] = useState(0);
  useRealtime("desktops", event => {
    if (!hostId || !event || typeof event !== "object" || !("id" in event) || typeof event.id !== "string") return;
    void fetch(api + "/desktops", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: event.id, hostId, ...desktopFeatures() }),
      signal: AbortSignal.timeout(5_000),
    }).catch(() => {});
  });

  useEffect(() => {
    if (!hostId || selected !== "") return;
    if (localStorage.getItem("wake-bb:setup-shown") && !enabled) return;
    localStorage.setItem("wake-bb:setup-shown", "1");
    toast("Set up “hey bb” on this desktop", {
      id: "wake-bb:setup", duration: 20_000,
      action: { label: "Set up", onClick: () => current.current.experimental_toSettings() },
    });
  }, [hostId, selected, enabled]);

  useEffect(() => {
    if (!enabled || !hostId || hostId !== selected) return;
    if (!navigator.locks || !navigator.mediaDevices) {
      toast.error("Open wake-bb in a secure BB desktop window with microphone support.");
      return;
    }
    const controller = new AbortController();
    const { signal } = controller;
    let phase: Phase = "starting";
    const channel = new BroadcastChannel("wake-bb:setup");
    signal.addEventListener("abort", () => channel.close(), { once: true });
    const announce = () => channel.postMessage({ phase });
    const heartbeat = () => {
      void reportPhase(hostId, phase).then(status => {
        if (status === 409) controller.abort();
      }).catch(() => { /* retry on the next heartbeat */ });
    };
    function setPhase(next: Phase) {
      if (signal.aborted) return;
      phase = next;
      heartbeat();
      announce();
    }
    const restart = () => setRetry(value => value + 1);
    void navigator.locks.request("wake-bb:microphone", { signal }, async () => {
      if (signal.aborted) return;
      channel.onmessage = ({ data }) => {
        if (data === "query") announce();
        if (data === "retry") restart();
      };
      const timer = window.setInterval(heartbeat, 20_000);
      signal.addEventListener("abort", () => clearInterval(timer), { once: true });
      try {
        // The companion may still be activating when BB opens after a restart.
        let companion = await checkHandsfree();
        for (const delay of [1_000, 3_000, 6_000]) {
          if (signal.aborted || companion !== "unavailable") break;
          await new Promise(resolve => setTimeout(resolve, delay));
          if (signal.aborted) return;
          companion = await checkHandsfree();
        }
        if (signal.aborted) return;
        if (companion !== "ready") {
          setPhase("needs-handsfree");
          throw new Error("Finish setting up Handsfree before listening.");
        }
        await listen({
          microphone, threshold, signal, onPhase: setPhase,
          onWake: () => wake(hostId, current.current, signal),
        });
      } catch (error) {
        if (signal.aborted) return;
        if (phase !== "needs-handsfree") {
          setPhase(error instanceof DOMException && error.name === "NotAllowedError" ? "blocked" : "unavailable");
          if (phase === "unavailable") {
            navigator.mediaDevices.addEventListener("devicechange", restart, { once: true, signal });
          }
        }
        toast.error("wake-bb · " + (error instanceof Error ? error.message : String(error)), {
          id: "wake-bb:error", duration: 15_000,
          action: { label: "Settings", onClick: () => current.current.experimental_toSettings() },
        });
        await new Promise(resolve => signal.addEventListener("abort", resolve, { once: true }));
      }
    }).catch(error => {
      if (!signal.aborted) console.warn("wake-bb microphone:", error);
    });
    return () => controller.abort();
  }, [enabled, hostId, selected, microphone, threshold, retry]);
  return null;
}

export default definePluginApp(app => {
  app.slots.experimental_appOverlay({ id: "handsfree-receiver", component: HandsfreeReceiver });
  app.slots.settingsSection({ id: "desktop", title: "Voice activation", component: DesktopSetup });
  app.slots.settingsSection({ id: "releases", title: "Release channel", component: ReleaseSettings });
});
