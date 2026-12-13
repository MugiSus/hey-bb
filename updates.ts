import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { z } from "zod";

const pluginId = "wake-bb";
const official = /^git:https:\/\/github\.com\/mugisus\/wake-bb(?:\.git)?@/i;
const stableTag = /^v(\d+)\.(\d+)\.(\d+)$/;

async function releaseChannel(bb: BbPluginApi) {
  const source = await bb.sdk.plugins.getSource({ pluginId });
  if (source.requested.startsWith("path:")) return { kind: "local" } as const;
  if (!official.test(source.requested) || !source.range || source.tagPrefix || source.subdirectory ||
      !source.resolvedTag || !stableTag.test(source.resolvedTag)) return { kind: "pinned" } as const;
  return { kind: "release", tag: source.resolvedTag, range: source.range } as const;
}

async function handsfreeBusy(bb: BbPluginApi) {
  const { plugins } = await bb.sdk.plugins.list();
  const companion = plugins.find(plugin => plugin.id === "handsfree");
  if (!companion?.enabled) return false;
  if (companion.status !== "running") return true;
  const result = await bb.sdk.plugins.callRpc({
    pluginId: "handsfree", method: "listSessions", input: null,
    outputSchema: z.object({ sessions: z.array(z.object({ ended: z.boolean() })) }),
  });
  return result.sessions.some(session => !session.ended);
}

export function registerUpdates(bb: BbPluginApi, enabled: () => Promise<boolean>, busy: () => boolean) {
  let applying = false;
  let disposed = false;
  bb.onDispose(() => { disposed = true; });

  async function status() {
    const channel = await releaseChannel(bb);
    const automatic = channel.kind === "release" && await enabled();
    return { ...channel, automatic, applying };
  }
  bb.http.route("GET", "/updates", async context => context.json(await status()));

  // BB already checks tracking sources periodically. Consume its cached
  // result instead of making a second round of GitHub requests.
  bb.background.schedule("release-update", "*/15 * * * *", async () => {
    if (applying || busy() || !await enabled()) return;
    const channel = await releaseChannel(bb);
    if (channel.kind !== "release") return;
    const entries = await bb.sdk.plugins.listUpdateResults();
    const entry = entries.find(result => result.id === pluginId);
    if (entry?.outcome !== "update-available" || !entry.candidate || entry.devMode) return;
    const { label, version } = entry.candidate;
    // For Git sources BB's label is the semantic version and version is
    // the immutable commit. Never expand the saved range or cross a minor.
    const installed = stableTag.exec(channel.tag)!;
    const next = stableTag.exec("v" + label);
    if (!next || next[1] !== installed[1] || next[2] !== installed[2] ||
        Number(next[3]) <= Number(installed[3]) || !/^[a-f0-9]{40}$/.test(version)) return;
    const previous = await bb.storage.kv.get<{ commit: string; at: number }>("last-update-attempt");
    if (previous?.commit === version && Date.now() - previous.at < 6 * 60 * 60 * 1000) return;
    if (await handsfreeBusy(bb) || !await enabled() || busy() || disposed) return;
    applying = true;
    try {
      await bb.storage.kv.set("last-update-attempt", { commit: version, at: Date.now() });
      bb.log.info("Updating wake-bb from " + channel.tag + " to v" + label);
      const result = await bb.sdk.plugins.applyUpdate({ pluginId, expectedVersion: version });
      if (result.outcome === "rolled-back") bb.log.warn("BB rolled back the wake-bb update");
    } finally {
      applying = false;
    }
  });
  return { status, applying: () => applying };
}
