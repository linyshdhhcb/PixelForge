// Run locally. Report only anonymous identifiers, categories and counts.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
const root = path.resolve("artifacts/qa/asset-quality/12");
fs.mkdirSync(root, { recursive: true });
const git = (...args) => execFileSync("git", args, { maxBuffer: 256 * 1024 * 1024, windowsHide: true });
const digest = (b) => createHash("sha256").update(b).digest("hex");
const rules = [
  [
    "token",
    /\b(?:sk-[a-z0-9_-]{24,}|github_pat_\w{45,}|gh[pousr]_\w{30,}|AKIA[A-Z0-9]{16}|AIza[\w-]{35}|xox[baprs]-[\w-]{20,})\b/i,
  ],
  ["private-key", /-----BEGIN (?:RSA |OPENSSH |EC |DSA )?PRIVATE KEY-----/],
  ["credentials", /(?:https?|postgres|mysql):\/\/[^\s/@:]+:[^\s/@]{6,}@/i],
  ["assigned-secret", /(?:api[_-]?key|access[_-]?token|password|secret)["']?\s*[:=]\s*["'][A-Za-z0-9._-]{20,}["']/i],
  ["user-path", /(?:[a-z]:[\\/]+Users[\\/]+(?!<|\$)|\/(?:Users|home)\/(?!<|\$))[\w.-]+[\\/]/i],
];
const report = {
  branch: "HEAD",
  commits: Number(git("rev-list", "--count", "HEAD")),
  blobs: 0,
  files: 0,
  findings: [],
};
const index = [];
function inspect(scope, where, b) {
  if (b.includes(0)) return;
  const body = b.toString("utf8");
  for (const [type, re] of rules) {
    const match = re.exec(body);
    if (!match) continue;
    const id = "RC-" + digest(scope + where + type).slice(0, 10);
    report.findings.push({ scope, type, id });
    index.push({ id, location: where, line: body.slice(0, match.index).split("\n").length });
  }
}
for (const file of git("ls-files", "-z", "--cached", "--others", "--exclude-standard")
  .toString()
  .split("\0")
  .filter(Boolean)) {
  if (!fs.existsSync(file)) continue;
  if (/(?:^|\/)(?:\.env$|\.runtime-settings-key|.*\.(?:pem|sqlite|exe|key)$)/i.test(file))
    throw Error("excluded file detected");
  inspect("tree", file, fs.readFileSync(file));
  report.files++;
}
const objects = git("rev-list", "--objects", "HEAD").toString().trim().split("\n");
const raw = execFileSync("git", ["cat-file", "--batch"], {
  input: objects.map((s) => s.slice(0, 40)).join("\n") + "\n",
  maxBuffer: 700 * 1024 * 1024,
  windowsHide: true,
});
let offset = 0;
for (const line of objects) {
  const end = raw.indexOf(10, offset),
    [, type, size] = raw.toString("ascii", offset, end).split(" ");
  offset = end + 1;
  if (["commit", "blob"].includes(type)) {
    inspect("history", line, raw.subarray(offset, offset + Number(size)));
    if (type === "blob") report.blobs++;
  }
  offset += Number(size) + 1;
}
fs.writeFileSync(path.join(root, "scan-index.json"), JSON.stringify(index, null, 2));
fs.writeFileSync(path.join(root, "scan.json"), JSON.stringify(report, null, 2));
console.log({
  commits: report.commits,
  blobs: report.blobs,
  files: report.files,
  findings: report.findings.length,
  types: [...new Set(report.findings.map((i) => i.type))],
});
