import { createHash } from "node:crypto";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { zipSync } from "fflate";
import { npm, releaseVersion } from "./npm.ts";

const version = releaseVersion();
if (process.env.RELEASE_TAG && process.env.RELEASE_TAG !== "v" + version) {
  throw new Error("The tag must match package.json.");
}

const files: Record<string, Uint8Array> = {};
function collect(root: string, relative: string) {
  const path = join(root, relative);
  for (const entry of readdirSync(path, { withFileTypes: true })) {
    const name = relative ? relative + "/" + entry.name : entry.name;
    if (name === "dist" || name === "node_modules/zod/src" || name === "node_modules/.bin" ||
        name === "node_modules/.package-lock.json") continue;
    if (entry.isDirectory()) collect(root, name);
    else if (entry.isFile()) files["hey-bb/" + name] = readFileSync(join(root, name));
    else throw new Error("Unsupported release entry " + name);
  }
}

const stage = mkdtempSync(join(tmpdir(), "hey-bb-release-"));
try {
  // Package a fresh production install. Never copy local credentials or the developer's node_modules.
  for (const name of [
    "package.json", "package-lock.json", "tsconfig.json", "app.tsx", "server.ts", "src",
    "model", "skills", "ready-chime.wav", "wake-keywords.txt", "PLUGIN_OVERVIEW.md", "README.md",
    "README.ja.md", "CONTRIBUTING.md", "RELEASING.md", "scripts",
  ]) cpSync(name, join(stage, name), { recursive: true });
  npm(stage, "ci", "--omit=dev", "--omit=optional", "--ignore-scripts", "--no-audit", "--no-fund");
  npm(stage, "run", "build");
  collect(stage, "");
} finally {
  rmSync(stage, { recursive: true, force: true });
}
const filename = "hey-bb-" + version + ".zip";
const zip = zipSync(files, { level: 6, mtime: new Date(1980, 0, 1) });
const digest = createHash("sha256").update(zip).digest("hex");
mkdirSync("release", { recursive: true });
writeFileSync(join("release", filename), zip);
writeFileSync(join("release", "SHA256SUMS"), digest + "  " + filename + "\n");
console.log("Created release/" + filename + " and release/SHA256SUMS");
