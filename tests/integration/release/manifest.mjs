// Fingerprint the committed source tree. Do not include private runs or generated reports.
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
const git = (...args) => execFileSync("git", args, { maxBuffer: 128 * 1024 * 1024, windowsHide: true });
const hash = (b) => createHash("sha256").update(b).digest("hex");
const paths = git("ls-files", "-z").toString().split("\0").filter(Boolean).sort();
if (git("status", "--porcelain").length) throw Error("A clean candidate is required");
if (paths.some((p) => /(^|\/)(\.env$|[^/]*\.sqlite|node_modules\/|artifacts\/)/i.test(p)))
  throw Error("Private file");
const files = Object.fromEntries(
  paths
    .filter((p) => /^(?:bun\.lock|starter\/|docs\/media\/)/.test(p))
    .map((p) => [p, hash(git("show", "HEAD:" + p))]),
);
const group = (prefix) => hash(JSON.stringify(Object.entries(files).filter(([p]) => p.startsWith(prefix))));
const report = {
  version: JSON.parse(git("show", "HEAD:package.json").toString("utf8")).version,
  schema: 28,
  commit: git("rev-parse", "HEAD").toString().trim(),
  tracked: paths.length,
  tree: hash(git("ls-tree", "-rz", "HEAD")),
  lock: files["bun.lock"],
  starter: group("starter/"),
  demo: group("docs/media/"),
  files,
};
const root = path.resolve("artifacts/qa/asset-quality/12");
fs.mkdirSync(root, { recursive: true });
fs.writeFileSync(path.join(root, "candidate.json"), JSON.stringify(report, null, 2) + "\n");
console.log(report.commit, report.tracked, report.tree, report.starter, report.demo);
