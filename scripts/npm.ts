import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

export function npm(cwd: string, ...args: string[]) {
  const cli = process.env.npm_execpath;
  if (!cli) throw new Error("Use npm run to start the release scripts.");
  execFileSync(process.execPath, [cli, ...args], { cwd, stdio: "inherit" });
}

// Read on demand so the publish step sees the version just written by npm.
export function releaseVersion(): string {
  const { version } = JSON.parse(readFileSync("package.json", "utf8"));
  const lock = JSON.parse(readFileSync("package-lock.json", "utf8"));
  if (typeof version !== "string" || !/^\d+\.\d+\.\d+$/.test(version) ||
      version !== lock.version || version !== lock.packages?.[""]?.version) {
    throw new Error("A stable version matching package-lock.json is required.");
  }
  return version;
}
