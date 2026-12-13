import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { zipSync } from "fflate";

const manifest = JSON.parse(readFileSync("package.json", "utf8"));
const lock = JSON.parse(readFileSync("package-lock.json", "utf8"));
const version = manifest.version;
if (!/^\d+\.\d+\.\d+$/.test(version) || version !== lock.version || version !== lock.packages[""].version) {
  throw new Error("A stable version matching package-lock.json is required.");
}
if (process.env.RELEASE_TAG && process.env.RELEASE_TAG !== "v" + version) {
  throw new Error("The tag must match package.json.");
}

function npm(cwd, ...args) {
  execFileSync(process.execPath, [process.env.npm_execpath, ...args], { cwd, stdio: "inherit" });
}

const files = {};
function collect(root, relative) {
  const path = join(root, relative);
  for (const entry of readdirSync(path, { withFileTypes: true })) {
    const name = relative ? relative + "/" + entry.name : entry.name;
    if (name === "dist" || name === "node_modules/zod/src" || name === "node_modules/.bin" ||
        name === "node_modules/.package-lock.json") continue;
    if (entry.isDirectory()) collect(root, name);
    else if (entry.isFile()) files["wake-bb/" + name] = readFileSync(join(root, name));
    else throw new Error("Unsupported release entry " + name);
  }
}

const stage = mkdtempSync(join(tmpdir(), "wake-bb-release-"));
try {
  // Package a fresh production install. Never copy local credentials or the developer's node_modules.
  for (const name of [
    "package.json", "package-lock.json", "tsconfig.json", "app.tsx", "setup.tsx", "server.ts",
    "listener.ts", "updates.ts", "handsfree.ts", "handsfree-realtime.ts", "detector.js", "microphone.js",
    "model", "skills", "ready-chime.wav", "wake-keywords.txt", "PLUGIN_OVERVIEW.md", "README.md",
    "README.ja.md", "CONTRIBUTING.md", "RELEASING.md", "scripts",
  ]) cpSync(name, join(stage, name), { recursive: true });
  npm(stage, "ci", "--omit=dev", "--omit=optional", "--ignore-scripts", "--no-audit", "--no-fund");
  npm(stage, "run", "build");
  collect(stage, "");
} finally {
  rmSync(stage, { recursive: true, force: true });
}
const filename = "wake-bb-" + version + ".zip";
const zip = zipSync(files, { level: 6, mtime: new Date(1980, 0, 1) });
const digest = createHash("sha256").update(zip).digest("hex");
mkdirSync("release", { recursive: true });
writeFileSync(join("release", filename), zip);
writeFileSync(join("release", "SHA256SUMS"), digest + "  " + filename + "\n");
console.log("Created release/" + filename + " and release/SHA256SUMS");
