import { execFileSync } from "node:child_process";
import { npm, releaseVersion } from "./npm.ts";

const bump = process.argv[2];
if (process.argv.length !== 3 || !bump || !["patch", "minor", "major"].includes(bump)) {
  throw new Error("Usage: npm run release -- patch|minor|major");
}
function git(...args: string[]) {
  return execFileSync("git", args, { encoding: "utf8" }).trim();
}
if (git("branch", "--show-current") !== "main" || git("status", "--porcelain")) {
  throw new Error("Start with a clean main branch.");
}
const remote = git("ls-remote", "--exit-code", "origin", "refs/heads/main").split(/\s+/)[0];
if (remote !== git("rev-parse", "HEAD")) throw new Error("Sync main with origin before releasing.");

// npm updates both version files, runs the version hooks and creates the commit and tag.
npm(".", "version", bump, "--tag-version-prefix=v",
  "--git-tag-version=true", "--ignore-scripts=false", "-m", "Release v%s");
const tag = "v" + releaseVersion();
if (git("rev-parse", tag + "^{commit}") !== git("rev-parse", "HEAD")) {
  throw new Error("The release tag does not match HEAD.");
}
execFileSync("git", ["push", "--atomic", "origin", "HEAD:refs/heads/main", "refs/tags/" + tag], {
  stdio: "inherit",
});
