import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { registerAssets } from "./src/server/assets";
import { registerCalls } from "./src/server/calls";
import { registerDesktops } from "./src/server/desktops";
import { registerCompanion } from "./src/server/handsfree";
import { defineSettings, wakeOptions } from "./src/server/settings";
import { registerUpdates } from "./src/server/updates";

export default async function activate(bb: BbPluginApi) {
  const { phrase, verify } = await registerAssets(bb, import.meta.url);
  const settings = await defineSettings(bb, phrase);
  const desktops = registerDesktops(bb, settings);
  registerCompanion(bb);
  const callState = registerCalls(bb, {
    phrase,
    getWake: async hostId => wakeOptions(await settings.get(), hostId),
    updating: () => updates.applying(),
  });
  const updates = registerUpdates(bb, async () => (await settings.get())["auto-update"], () => callState() !== "idle");

  bb.cli.register({
    name: "hey-bb",
    summary: "Inspect wake detection, desktop capabilities and bundled files",
    async run(args) {
      const json = (value: unknown) => ({ exitCode: 0, stdout: JSON.stringify(value) });
      switch (args.length === 1 ? args[0] : undefined) {
        case "updates":
          return json(await updates.status());
        case "devices":
          return json(await desktops.devices());
        case "status": {
          const values = await settings.get();
          const hostId = values["desktop-host-id"];
          return json({
            phase: desktops.phase(values.enabled, hostId), enabled: values.enabled, phrase, threshold: values.threshold,
            "desktop-host-id": hostId,
            "speech-pause-ms": values["speech-pause-ms"],
            "idle-timeout-ms": values["idle-timeout-ms"],
            "confirm-farewell": values["confirm-farewell"],
            session: callState(),
          });
        }
        case "prepare":
          await verify();
          return { exitCode: 0, stdout: "hey-bb runtime and model files are ready" };
        default:
          return { exitCode: 1, stderr: "Usage: bb hey-bb status | devices | prepare | updates" };
      }
    },
  });
}
