// Check the repository's file links offline. The README renderer checks its section anchors.
import { execFileSync } from "node:child_process";
import { lstatSync, readFileSync } from "node:fs";
import { posix as path } from "node:path";

const files = new Set(execFileSync("git", ["ls-files", "-z"], { encoding: "utf8" }).split("\0").filter(Boolean));
const folders = new Set(["."]);
for (const file of files) {
  for (let dir = path.dirname(file); !folders.has(dir); dir = path.dirname(dir)) folders.add(dir);
}

const pages = new Map();
const errors = [];
let total = 0;
for (const file of files) {
  if (!file.endsWith(".md") || file.startsWith("resources/pixelbolt-art/upstream/")) continue;
  const fromDocs = file.startsWith("docs/");
  const edges = new Set();
  if (fromDocs) pages.set(file, edges);
  if (!lstatSync(file, { throwIfNoEntry: false })?.isFile()) {
    errors.push("Missing or linked Markdown file → " + file);
    continue;
  }
  const prose = readFileSync(file, "utf8").replace(/^```[^\n]*\n[\s\S]*?^```[^\n]*/gm, "");
  for (const [, markdown, html] of prose.matchAll(/\]\(<?([^\s)>]+)>?(?:\s+"[^"]*")?\)|(?:href|src)="([^"]+)"/g)) {
    const raw = markdown ?? html;
    if (!raw || /^(?:[a-z][\w+.-]*:|\/\/|#)/i.test(raw)) continue;
    const target = decodeURIComponent(raw.split(/[?#]/)[0]);
    const resolved = path.join(target.startsWith("/") ? "." : path.dirname(file), target).replace(/\/$/, "");
    total++;
    if (!files.has(resolved) && !folders.has(resolved)) errors.push(file + " → " + raw);
    if (fromDocs) edges.add(folders.has(resolved) ? path.join(resolved, "README.md") : resolved);
  }
}

const seen = new Set(["docs/README.md"]);
for (const file of seen) {
  for (const edge of pages.get(file) ?? []) if (pages.has(edge)) seen.add(edge);
}
for (const page of pages.keys()) if (!seen.has(page)) errors.push("Unreachable from docs/README.md → " + page);
console.log("Local links", total, "· reachable docs", seen.size, "/", pages.size);
if (errors.length) {
  console.error(errors.join("\n"));
  process.exitCode = 1;
}
