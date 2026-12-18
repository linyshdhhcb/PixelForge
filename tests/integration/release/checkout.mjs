import path from "node:path";
import fs from "node:fs";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
const root = path.resolve("artifacts/qa/asset-quality/12"),
  name = process.argv[2];
if (!/^[a-z0-9-]+$/.test(name)) throw Error("use a fresh name");
const dest = path.join(root, name);
fs.mkdirSync(dest);
const files = execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], {
  encoding: "utf8",
})
  .split("\0")
  .filter(Boolean);
const entries = [];
for (const key of files.sort()) {
  if (/\.(?:test|spec)\.[jt]sx?$/.test(key)) continue;
  if (
    !/^(?:web\/|scripts\/|tests\/integration\/|src\/|starter\/|schemas\/|vendor\/|resources\/|\.env\.example$|package\.json$|bun\.lock$|tsconfig\.json$|LICENSE$)/.test(
      key,
    ) ||
    !fs.existsSync(key)
  )
    continue;
  if (
    /(?:^|\/)(?:\.env$|node_modules\/|\.git\/|\.next\/|.*\.sqlite|\.runtime-settings-key)/.test(key) ||
    !fs.lstatSync(key).isFile()
  )
    throw Error("unexpected release input");
  const to = path.join(dest, key);
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.copyFileSync(key, to);
  entries.push([key, createHash("sha256").update(fs.readFileSync(to)).digest("hex")]);
}
fs.writeFileSync(path.join(root, name + ".files.json"), JSON.stringify(entries));
console.log(entries.length, "runtime files copied");
