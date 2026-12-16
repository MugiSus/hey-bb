import { useEffect, useRef, useState } from "react";
import { definePluginApp, useBbNavigate, useRealtime } from "@get-bb/plugin-sdk/app";
import { toast } from "sonner";
import { handsfreeReady, post, reportListener } from "./src/desktop/api";
import { wake } from "./src/desktop/call";
import { desktopFeatures, useDesktop } from "./src/desktop/devices";
import { listen } from "./src/desktop/listener";
import { DesktopSetup } from "./src/desktop/setup";

function HandsfreeReceiver() {
  const navigate = useBbNavigate();
  const current = useRef(navigate);
  current.current = navigate;
  const { hostId, selected, enabled, active, microphone, threshold } = useDesktop();
  const [retry, setRetry] = useState(0);
  useRealtime("desktops", event => {
    if (!hostId || !event || typeof event !== "object" || !("id" in event) || typeof event.id !== "string") return;
    void post("/desktops", { id: event.id, hostId, ...desktopFeatures() }).catch(() => {});
  });

  useEffect(() => {
    if (!hostId || selected !== "") return;
    if (localStorage.getItem("hey-bb:setup-shown") && !enabled) return;
    localStorage.setItem("hey-bb:setup-shown", "1");
    toast("Set up “hey bb” on this desktop", {
      id: "hey-bb:setup", duration: 20_000,
      action: { label: "Set up", onClick: () => current.current.experimental_toSettings() },
    });
  }, [hostId, selected, enabled]);

  useEffect(() => {
    if (!hostId || !active) return;
    if (!navigator.locks || !navigator.mediaDevices) {
      toast.error("Open hey-bb in a secure BB desktop window with microphone support.");
      return;
    }
    const controller = new AbortController();
    const { signal } = controller;
    const restart = () => setRetry(value => value + 1);
    void navigator.locks.request("hey-bb:microphone", { signal }, async () => {
      if (signal.aborted) return;
      const setPhase = reportListener(hostId, controller, restart);
      function waitForRetry(phase: "needs-handsfree" | "blocked" | "unavailable", message: string) {
        if (signal.aborted) return;
        setPhase(phase);
        if (phase === "unavailable") {
          navigator.mediaDevices.addEventListener("devicechange", restart, { once: true, signal });
        }
        toast.error("hey-bb · " + message, {
          id: "hey-bb:error", duration: 15_000,
          action: { label: "Settings", onClick: () => current.current.experimental_toSettings() },
        });
        // Keep other windows from prompting again before the user retries.
        return new Promise<void>(resolve => signal.addEventListener("abort", () => resolve(), { once: true }));
      }
      try {
        if (!await handsfreeReady(signal)) {
          return waitForRetry("needs-handsfree", "Finish setting up Handsfree before listening.");
        }
        await listen({
          microphone, threshold, signal, onPhase: setPhase,
          onWake: playCue => wake(hostId, current.current, signal, playCue),
        });
      } catch (error) {
        const blocked = error instanceof DOMException && error.name === "NotAllowedError";
        return waitForRetry(blocked ? "blocked" : "unavailable", error instanceof Error ? error.message : String(error));
      }
    }).catch(error => {
      if (!signal.aborted) console.warn("hey-bb microphone:", error);
    }).finally(() => controller.abort());
    return () => controller.abort();
  }, [active, hostId, microphone, threshold, retry]);
  return null;
}

export default definePluginApp(app => {
  app.slots.experimental_appOverlay({ id: "handsfree-receiver", component: HandsfreeReceiver });
  app.slots.settingsSection({ id: "desktop", title: "Voice activation", component: DesktopSetup });
});
