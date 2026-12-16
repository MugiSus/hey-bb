import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { z } from "zod";
import { labels } from "../setting-labels";

export async function defineSettings(bb: BbPluginApi, phrase: string) {
  const settings = bb.settings.define({
    enabled: {
      type: "boolean", label: "Listen for the wake word", default: false,
      description: "For first use, choose Listen on this desktop under Voice activation.",
    },
    "desktop-host-id": {
      type: "string", label: "Desktop ID", default: "",
      description: "Set automatically when you choose this desktop below.",
    },
    microphone: {
      type: "string", label: labels.microphone, default: "",
      description: "Leave blank for the system default, or choose an available input on the listening desktop.",
    },
    threshold: {
      type: "number",
      label: labels.threshold,
      description: `Lower values make ${phrase} easier to trigger.`,
      default: 0.1,
      experimental_schema: z.number().min(0).max(1),
    },
    "speech-pause-ms": {
      type: "number",
      label: labels.pause,
      description: "Time Handsfree waits after your speech pauses during a wake-started call.",
      default: 3_000,
      experimental_schema: z.number().int().nonnegative(),
    },
    "idle-timeout-ms": {
      type: "number",
      label: labels.idle,
      description: "Time to wait for a first request or a follow-up before closing Handsfree.",
      default: 5_000,
      experimental_schema: z.number().int().positive(),
    },
    "confirm-farewell": {
      type: "boolean", label: "Hang up on goodbye", default: true,
      description: "End a wake-started call when you say goodbye.",
    },
    "use-handsfree-prompt": {
      type: "boolean", label: labels.inherit, default: true,
    },
    "wake-prompt": {
      type: "string", label: labels.prompt, default: "",
      experimental_multiline: true, experimental_schema: z.string().max(20_000),
      description: "Leave blank to use the Handsfree prompt.",
    },
    "auto-update": {
      type: "boolean", label: "Automatically install patch releases", default: false,
      description: "For official Git version ranges only. BB installs compatible updates while idle. Updates run with full plugin access.",
    },
  });

  const legacyPrompt = await bb.storage.kv.get<{ inherit: boolean; text: string }>("wake-prompt");
  if (legacyPrompt) {
    await settings.experimental_set({ "use-handsfree-prompt": legacyPrompt.inherit, "wake-prompt": legacyPrompt.text });
    await bb.storage.kv.delete("wake-prompt");
  }

  return settings;
}

export type Settings = Awaited<ReturnType<typeof defineSettings>>;
type Values = Awaited<ReturnType<Settings["get"]>>;

export function listeningOn(values: Values, hostId: unknown) {
  return values.enabled && !!values["desktop-host-id"] && values["desktop-host-id"] === hostId;
}

export function wakeOptions(values: Values, hostId: string) {
  if (!listeningOn(values, hostId)) return;
  const prompt = values["wake-prompt"];
  return {
    ...(!values["use-handsfree-prompt"] && prompt.trim() ? { instructions: prompt } : {}),
    speechPauseMs: values["speech-pause-ms"],
    idleTimeoutMs: values["idle-timeout-ms"],
    confirmFarewell: values["confirm-farewell"],
  };
}
