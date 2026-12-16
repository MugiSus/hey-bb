import { useEffect, useState } from "react";
import { useSettings } from "@get-bb/plugin-sdk/app";

async function desktopId() {
  const desktop = (window as Window & {
    bbDesktop?: { browser?: { getTarget?: () => Promise<{ hostId: string } | null> } };
  }).bbDesktop;
  // A connected web browser must never acquire the desktop's microphone.
  if (!desktop) return;
  const target = await desktop.browser?.getTarget?.().catch(() => null);
  if (target?.hostId) return target.hostId;
  const key = "hey-bb:desktop-id";
  const id = localStorage.getItem(key) ?? crypto.randomUUID();
  localStorage.setItem(key, id);
  return id;
}

// A desktop can advertise its capabilities without asking for permission,
// enumerating microphones, or starting an audio context.
export function desktopFeatures() {
  const platform = navigator.platform;
  return {
    platform: /^Win/.test(platform) ? "Windows" : /^Mac/.test(platform) ? "macOS" :
      /^Linux/.test(platform) ? "Linux" : "other",
    mediaDevices: typeof navigator.mediaDevices?.getUserMedia === "function",
    webAudio: typeof AudioContext !== "undefined" && typeof AudioWorkletNode !== "undefined",
    webAssembly: typeof WebAssembly !== "undefined",
    locks: Boolean(navigator.locks),
    webRTC: typeof RTCPeerConnection !== "undefined",
  };
}

export function useDesktop() {
  const { values } = useSettings();
  const [hostId, setId] = useState<string | null>();
  useEffect(() => {
    void desktopId().then(value => setId(value ?? null), () => setId(null));
  }, []);
  const selected = values?.["desktop-host-id"];
  const enabled = values?.enabled === true;
  return {
    hostId, selected, enabled,
    active: enabled && !!hostId && hostId === selected,
    microphone: String(values?.microphone ?? "").trim(),
    threshold: Number(values?.threshold ?? 0.1),
  };
}
