import { useEffect, useRef, useState } from "react";
import { definePluginApp, useBbNavigate, useRealtime, useSettings } from "@get-bb/plugin-sdk/app";
import { toast } from "sonner";
import type { Phase } from "./src/protocol";
import { post, reportPhase, setupChannel } from "./src/desktop/api";
import { wake } from "./src/desktop/call";
import { desktopFeatures, listen } from "./src/desktop/listener";
import { checkHandsfree, DesktopSetup, ReleaseSettings, WakePromptSettings, useDesktop } from "./src/desktop/setup";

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
    void post("/desktops", { id: event.id, hostId, ...desktopFeatures() }).catch(() => {});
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
    const channel = new BroadcastChannel(setupChannel);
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
          onWake: playCue => wake(hostId, current.current, signal, playCue),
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
  app.slots.settingsSection({ id: "prompt", title: "Wake prompt", component: WakePromptSettings });
  app.slots.settingsSection({ id: "releases", title: "Release channel", component: ReleaseSettings });
});
