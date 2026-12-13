import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

const bump = process.argv[2];
if (process.argv.length !== 3 || !["patch", "minor", "major"].includes(bump)) {
  throw new Error("Usage: npm run release -- patch|minor|major");
}
function git(...args) {
  return execFileSync("git", args, { encoding: "utf8" }).trim();
}
if (git("branch", "--show-current") !== "main" || git("status", "--porcelain")) {
  throw new Error("Start with a clean main branch.");
}
const remote = git("ls-remote", "--exit-code", "origin", "refs/heads/main").split(/\s+/)[0];
if (remote !== git("rev-parse", "HEAD")) throw new Error("Sync main with origin before releasing.");

// npm updates both version files, runs the version hooks and creates the commit and tag.
execFileSync(process.execPath, [
  process.env.npm_execpath, "version", bump, "--tag-version-prefix=v",
  "--git-tag-version=true", "--ignore-scripts=false", "-m", "Release v%s",
], { stdio: "inherit" });
const tag = "v" + JSON.parse(readFileSync("package.json", "utf8")).version;
if (git("rev-parse", tag + "^{commit}") !== git("rev-parse", "HEAD")) {
  throw new Error("The release tag does not match HEAD.");
}
execFileSync("git", ["push", "--atomic", "origin", "HEAD:refs/heads/main", "refs/tags/" + tag], {
  stdio: "inherit",
});
