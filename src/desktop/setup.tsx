import { useEffect, useState } from "react";
import { useSdk, useSettings } from "@get-bb/plugin-sdk/app";
import type { Phase, PromptSettings } from "../protocol";
import { api, post, setupChannel } from "./api";
import { desktopId } from "./listener";

const handsfreeSource = "git:https://github.com/swairshah/bb-handsfree.git@a1cf21c64a0a27e4046d7d67f0af4d12ec33055a";
const companionHelp = {
  absent: "Handsfree by swairshah is required. Installing v0.1.6 gives this community plugin access to BB and your computer.",
  disabled: "Handsfree is installed but disabled.",
  unavailable: "Check Handsfree in Installed plugins, then retry.",
  model: "Choose a Realtime model under Handsfree → Models & voice.",
  "sign-in": "Sign in with Codex or set an OpenAI API key in Handsfree settings.",
  ready: "Handsfree is ready.",
};
type Companion = keyof typeof companionHelp;
const phaseLabel: Record<Phase, string> = {
  starting: "Starting the local detector…",
  listening: "Listening for “hey bb” on this desktop.",
  blocked: "Allow microphone access for BB in system settings, then retry.",
  unavailable: "Check your microphone and retry.",
  "needs-handsfree": "Waiting for Handsfree.",
  paused: "Wake detection paused during the call.",
};

export async function checkHandsfree(): Promise<Companion> {
  const response = await fetch(api + "/companion", { cache: "no-store", signal: AbortSignal.timeout(10_000) });
  if (!response.ok) throw new Error("Could not check Handsfree. Check that v0.1.6 is running.");
  return (await response.json()).state;
}

export function useDesktop() {
  const [id, setId] = useState<string | null>();
  useEffect(() => {
    void desktopId().then(value => setId(value ?? null), () => setId(null));
  }, []);
  return id;
}

export function WakePromptSettings() {
  const [saved, setSaved] = useState<PromptSettings>();
  const [draft, setDraft] = useState<PromptSettings>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    void fetch(api + "/prompt", { signal: controller.signal }).then(async response => {
      if (!response.ok) throw new Error("Could not load prompt settings.");
      const settings: PromptSettings = await response.json();
      setSaved(settings);
      setDraft(settings);
    }).catch(e => { if (!controller.signal.aborted) setError(e.message); });
    return () => controller.abort();
  }, []);
  if (!draft || !saved) return <p role="status">{error || "Loading…"}</p>;
  const changed = draft.inherit !== saved.inherit || draft.text !== saved.text;
  async function save(settings: PromptSettings) {
    setBusy(true);
    setError("");
    try {
      const response = await post("/prompt", settings);
      if (!response.ok) throw new Error("Could not save prompt settings.");
      setSaved(settings);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }
  return <fieldset disabled={busy} className="flex flex-col items-start gap-2 text-sm">
    <label><input type="checkbox" role="switch" checked={draft.inherit}
      onChange={e => setDraft({ ...draft, inherit: e.target.checked })} /> Use Handsfree prompt</label>
    {!draft.inherit && <label className="w-full">Prompt for wake-started calls
      <textarea className="block w-full rounded-md border bg-background p-2" rows={5}
        maxLength={20000} value={draft.text} onChange={e => setDraft({ ...draft, text: e.target.value })} />
    </label>}
    <button type="button" className="rounded-md border px-3 py-1 disabled:opacity-50"
      disabled={!changed || (!draft.inherit && !draft.text.trim())} onClick={() => void save(draft)}>Save</button>
    {error && <p role="alert">{error}</p>}
  </fieldset>;
}

export function ReleaseSettings() {
  const { values } = useSettings();
  const [channel, setChannel] = useState<{ kind: string; tag?: string; range?: string }>();
  useEffect(() => {
    const controller = new AbortController();
    void fetch(api + "/updates", { cache: "no-store", signal: controller.signal })
      .then(response => response.ok ? response.json() : { kind: "unknown" })
      .then(setChannel)
      .catch(() => { if (!controller.signal.aborted) setChannel({ kind: "unknown" }); });
    return () => controller.abort();
  }, []);
  if (!channel) return null;
  return <div className="flex flex-col gap-1 text-sm">
    <p>{channel.kind === "release"
      ? channel.tag + " · " + channel.range + " · Auto-update " + (values?.["auto-update"] ? "on" : "off")
      : channel.kind === "unknown" ? "Could not read the installation source."
      : (channel.kind === "local" ? "Local folder or ZIP." : "Fixed or custom source.") +
        " Automatic updates are inactive. Use the official Git version range for automatic patch releases."}</p>
    <a href="https://github.com/MugiSus/wake-bb/releases" target="_blank" rel="noreferrer" className="underline">
      GitHub Releases
    </a>
  </div>;
}

export function DesktopSetup() {
  const id = useDesktop();
  const { values } = useSettings();
  const sdk = useSdk();
  const [companion, setCompanion] = useState<Companion>();
  const [phase, setPhase] = useState<Phase>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [microphones, setMicrophones] = useState<MediaDeviceInfo[]>([]);
  const active = values?.enabled && values["desktop-host-id"] === id;
  const running = active && phase && ["starting", "listening", "paused"].includes(phase);

  useEffect(() => {
    if (!id) return;
    void checkHandsfree().then(setCompanion, error => setError(error.message));
    const channel = new BroadcastChannel(setupChannel);
    channel.onmessage = ({ data }) => { if (data?.phase) setPhase(data.phase); };
    channel.postMessage("query");
    return () => channel.close();
  }, [id]);

  useEffect(() => {
    if (!active || !navigator.mediaDevices) return;
    const refresh = () => {
      void navigator.mediaDevices.enumerateDevices().then(devices => setMicrophones(
        devices.filter(d => d.kind === "audioinput" && d.label && d.deviceId !== "default"),
      )).catch(() => setMicrophones([]));
    };
    refresh();
    navigator.mediaDevices.addEventListener("devicechange", refresh);
    return () => navigator.mediaDevices.removeEventListener("devicechange", refresh);
  }, [active, phase]);

  if (id === null) return <p>Open these settings in the BB desktop app to choose the microphone device.</p>;
  if (!id || !values) return null;

  async function setup() {
    if (!id) return;
    setBusy(true);
    setError("");
    try {
      if (running) {
        await sdk.plugins.updateSettings({ pluginId: "wake-bb", values: { enabled: false } });
        setPhase(undefined);
        return;
      }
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
        const moving = values?.["desktop-host-id"] && values["desktop-host-id"] !== id;
        await sdk.plugins.updateSettings({
          pluginId: "wake-bb", values: { "desktop-host-id": id, enabled: true, ...(moving ? { microphone: "" } : {}) },
        });
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  const label = running ? "Stop listening"
    : companion === "absent" ? "Install Handsfree & enable"
    : companion === "disabled" ? "Enable Handsfree & listen"
    : companion !== "ready" || active ? "Retry"
    : values.enabled && values["desktop-host-id"] ? "Move listening to this desktop" : "Listen on this desktop";
  return (
    <div className="flex flex-col items-start gap-2 text-sm">
      <p>Keep BB open. Wake detection runs locally. After “hey bb”, Handsfree sends call audio to OpenAI.</p>
      <p aria-live="polite">{active && phase ? phaseLabel[phase] : companion && companionHelp[companion]}</p>
      {active && phase === "needs-handsfree" && companion && <p>{companionHelp[companion]}</p>}
      {active && (microphones.length > 0 || values.microphone) && (
        <label>Wake microphone{" "}
          <select className="max-w-full rounded-md border bg-background p-1" disabled={busy}
            value={String(values.microphone || "")}
            onChange={event => {
              setError("");
              void sdk.plugins.updateSettings({ pluginId: "wake-bb", values: { microphone: event.target.value } })
                .catch(error => setError(error.message));
            }}>
            <option value="">System default</option>
            {microphones.map(device => <option key={device.deviceId} value={device.label}>{device.label}</option>)}
            {values.microphone && !microphones.some(device => device.label === values.microphone) &&
              <option value={String(values.microphone)}>{String(values.microphone)}</option>}
          </select>
        </label>
      )}
      {error && <p role="alert">{error}</p>}
      <button type="button" disabled={busy} onClick={setup}
        className="rounded-md border px-3 py-1.5 font-medium hover:bg-muted disabled:opacity-50">
        {busy ? "Working…" : label}
      </button>
    </div>
  );
}
