// Build an isolated checkout from tracked and new implementation files only.
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
const root = path.resolve("artifacts/qa/asset-quality/11");
const name = process.argv[2];
if (!/^clean-[a-z0-9]+$/.test(name)) throw Error("fresh copy name required");
const dest = path.join(root, name);
if (fs.existsSync(dest)) throw Error("use a new clean directory");
const list = execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], {
  encoding: "utf8",
}).split("\0");
for (const file of list) {
  if (
    !/^(?:resources\/|vendor\/|src\/|scripts\/|tests\/integration\/|web\/|starter\/|schemas\/|package\.json$|tsconfig\.json$|bun\.lock$|bunfig\.toml$|\.env\.example$|LICENSE$)/.test(
      file,
    ) ||
    /\.test\.[jt]s$|\/e2e\/|(^|\/)\.env$/.test(file) ||
    !fs.existsSync(file)
  )
    continue;
  const to = path.join(dest, file);
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.copyFileSync(file, to);
}
console.log("Prepared " + name);
