import { useEffect, useId, useRef, useState } from "react";
import { useSdk } from "@get-bb/plugin-sdk/app";
import { phases, type Phase, type Companion } from "../protocol";
import { labels } from "../setting-labels";
import { checkHandsfree, setupChannel } from "./api";
import { useDesktop } from "./devices";

const handsfreeSource = "git:https://github.com/swairshah/bb-handsfree.git@a1cf21c64a0a27e4046d7d67f0af4d12ec33055a";
const companionHelp: Record<Companion, string> = {
  absent: "Handsfree by swairshah is required. Installing v0.1.6 gives this community plugin access to BB and your computer.",
  disabled: "Handsfree is installed but disabled.",
  unavailable: "Check Handsfree in Installed plugins, then retry.",
  model: "Choose a Realtime model under Handsfree → Models & voice.",
  "sign-in": "Sign in with Codex or set an OpenAI API key in Handsfree settings.",
  ready: "Handsfree is ready.",
};
const phaseLabel: Record<Phase, string> = {
  starting: "Starting the local detector…",
  listening: "Listening for “hey bb” on this desktop.",
  blocked: "Allow microphone access for BB in system settings, then retry.",
  unavailable: "Check your microphone and retry.",
  "needs-handsfree": "Waiting for Handsfree.",
  paused: "Wake detection paused during the call.",
};

// BB 0.51 exposes steps and visibility only through the rendered controls.
function useConfigurationInputs(listId: string) {
  const list = useRef<HTMLDataListElement>(null);
  useEffect(() => {
    const page = list.current?.closest('[data-testid="plugin-detail-hey-bb"]');
    if (!page) return;
    function sync(root: Element) {
      const input = (label: string) => root.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`);
      for (const [label, step] of [[labels.threshold, "0.01"], [labels.pause, "500"], [labels.idle, "500"]] as const) {
        const field = input(label);
        if (field) field.step = step;
      }
      input(labels.microphone)?.setAttribute("list", listId);
      const toggle = root.querySelector(`[role="switch"][aria-label="${labels.inherit}"]`);
      let row = root.querySelector(`textarea[aria-label="${labels.prompt}"]`)?.parentElement;
      while (toggle && row?.parentElement && row !== root) {
        if (row.parentElement.contains(toggle)) {
          row.style.display = toggle.getAttribute("aria-checked") === "true" ? "none" : "";
          break;
        }
        row = row.parentElement;
      }
    }
    sync(page);
    const observer = new MutationObserver(() => sync(page));
    observer.observe(page, { childList: true, subtree: true, attributes: true, attributeFilter: ["aria-checked"] });
    return () => observer.disconnect();
  }, [listId]);
  return list;
}

function useListenerStatus(active: boolean) {
  const [phase, setPhase] = useState<Phase>();
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  useEffect(() => {
    if (!active) {
      setPhase(undefined);
      setDevices([]);
      return;
    }
    const controller = new AbortController();
    const { signal } = controller;
    const refresh = () => {
      void navigator.mediaDevices?.enumerateDevices().then(items => {
        if (!signal.aborted) setDevices(items.filter(d => d.kind === "audioinput" && d.label && d.deviceId !== "default"));
      }).catch(() => {});
    };
    const channel = new BroadcastChannel(setupChannel);
    channel.onmessage = ({ data }) => {
      if (!phases.includes(data?.phase)) return;
      setPhase(data.phase);
      if (data.phase === "listening") refresh();
    };
    channel.postMessage("query");
    refresh();
    navigator.mediaDevices?.addEventListener("devicechange", refresh, { signal });
    return () => {
      controller.abort();
      channel.close();
    };
  }, [active]);
  return { phase, devices };
}

export function DesktopSetup() {
  const listId = useId();
  const list = useConfigurationInputs(listId);
  const { hostId, active, selected, enabled } = useDesktop();
  const { phase, devices } = useListenerStatus(active);
  const sdk = useSdk();
  const [companion, setCompanion] = useState<Companion>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const running = active && phase && ["starting", "listening", "paused"].includes(phase);

  useEffect(() => {
    if (!hostId) return;
    const controller = new AbortController();
    void checkHandsfree(controller.signal).then(setCompanion, error => {
      if (!controller.signal.aborted) setError(error.message);
    });
    return () => controller.abort();
  }, [hostId]);

  async function setup() {
    if (!hostId) return;
    setBusy(true);
    setError("");
    try {
      if (companion === "absent") await sdk.plugins.install({ source: handsfreeSource });
      if (companion === "disabled") await sdk.plugins.enable({ pluginId: "handsfree" });
      const state = await checkHandsfree();
      setCompanion(state);
      if (state !== "ready") return;
      if (active) {
        const channel = new BroadcastChannel(setupChannel);
        channel.postMessage("retry");
        channel.close();
      } else {
        const moving = selected && selected !== hostId;
        await sdk.plugins.updateSettings({
          pluginId: "hey-bb", values: { "desktop-host-id": hostId, enabled: true, ...(moving ? { microphone: "" } : {}) },
        });
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  const label = companion === "absent" ? "Install Handsfree & enable"
    : companion === "disabled" ? "Enable Handsfree & listen"
    : companion !== "ready" || active ? "Retry"
    : enabled && selected ? "Move listening to this desktop" : "Listen on this desktop";
  return <>
    <datalist id={listId} ref={list}>
      {active && devices.map(d => <option key={d.deviceId} value={d.label} />)}
    </datalist>
    {hostId === null && <p>Open these settings in the BB desktop app to choose the microphone device.</p>}
    {hostId && selected !== undefined && <div className="flex flex-col items-start gap-2 text-sm">
      <p>Keep BB open. Wake detection runs locally. After “hey bb”, Handsfree sends call audio to OpenAI.</p>
      <p aria-live="polite">{active && phase ? phaseLabel[phase] : companion && companionHelp[companion]}</p>
      {active && phase === "needs-handsfree" && companion && <p>{companionHelp[companion]}</p>}
      {error && <p role="alert">{error}</p>}
      {!running && <button type="button" disabled={busy} onClick={setup}
        className="rounded-md border px-3 py-1.5 font-medium hover:bg-muted disabled:opacity-50">
        {busy ? "Working…" : label}
      </button>}
    </div>}
  </>;
}
