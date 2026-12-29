import { execFileSync } from "node:child_process";
import { lstatSync, realpathSync } from "node:fs";
import { resolve } from "node:path";

const scripts = [
  "scripts/local/shutdown.mjs",
  "scripts/migrate.ts",
  "scripts/starter-data.ts",
];
export const sections = "src/server/generation/engines/voxel/sections.py";

const roots = [
  "package.json", "bun.lock", "tsconfig.json", "LICENSE", "THIRD_PARTY_NOTICES.md",
  "starter", "schemas", "src", "resources", "vendor", "demos",
  "web/app", "web/public", "web/shared", "web/features",
  "web/package.json", "web/tsconfig.json", "web/next.config.ts",
];

export function runtimeFiles(tracked) {
  const files = tracked.filter(file => {
    if (!file || /[\\:]|(^|\/)\.{1,2}(\/|$)/.test(file)) return false;
    if (scripts.includes(file) || file === sections) return true;
    if (!roots.some(root => file === root || file.startsWith(root + "/"))) return false;
    return !/(?:^|\/)(?:tests|__tests__|node_modules)\/|\.(?:test|spec)\.[cm]?[jt]sx?$|\.env|\.(?:key|pem|psd|py|sqlite3?)$/i.test(file);
  });
  for (const required of [...scripts, sections]) {
    if (!files.includes(required)) throw Error("Missing desktop input: " + required);
  }
  return files;
}

export function trackedRuntimeFiles(root) {
  const tracked = execFileSync("git", ["ls-files", "-z", "--", ...roots, ...scripts], {
    cwd: root, encoding: "utf8",
  }).split("\0");
  const files = runtimeFiles(tracked);
  const base = realpathSync.native(root);
  for (const file of files) {
    const input = resolve(base, file);
    if (!lstatSync(input).isFile() || realpathSync.native(input) !== input) {
      throw Error("Desktop input must be a regular local file: " + file);
    }
  }
  return files;
}
