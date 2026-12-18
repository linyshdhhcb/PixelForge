import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { REPO_ROOT } from "@/server/config";
import { sha } from "./base";

export function sourceStamp() {
  const git = (...args: string[]) =>
    execFileSync("git", args, { cwd: REPO_ROOT, encoding: "utf8", windowsHide: true }).trim();
  const files = git(
    "ls-files",
    "--cached",
    "--others",
    "--exclude-standard",
    "-z",
    "--",
    "src",
    "schemas",
    "package.json",
    "bun.lock",
  )
    .split("\0")
    .filter(Boolean)
    .sort();
  const source = sha(JSON.stringify(files.map((name) => [name, sha(readFileSync(path.join(REPO_ROOT, name)))])));
  return { commit: git("rev-parse", "HEAD"), source };
}
