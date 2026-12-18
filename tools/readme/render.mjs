import { readFileSync, writeFileSync } from "node:fs";
import assert from "node:assert/strict";

const read = file => readFileSync(file, "utf8").replaceAll("\r\n", "\n");
const { counts } = JSON.parse(read("starter/manifest.json"));
counts.static = counts.assets - counts.animated;
const template = read("tools/readme/template.md.in").replace(/@(\w+)@/g, (_, key) => {
  assert(Number.isSafeInteger(counts[key]) && counts[key] >= 0, key);
  return String(counts[key]);
});

const mode = process.argv[2];
assert(["--check", "--write"].includes(mode), "Expected --check or --write");
for (const file of ["README.md", "README.zh-CN.md"]) {
  const result = template.replace(/\{\{([^{}|\n]+)\|([^{}|\n]+)\}\}/g, (_, en, zh) => {
    assert(en.trim() && zh.trim(), "Missing translation");
    return file === "README.md" ? en : zh;
  });
  assert(!/\{\{|\}\}/.test(result), "Invalid bilingual block");
  if (mode === "--write") writeFileSync(file, result);
  else if (read(file) !== result) {
    console.error(file + " is out of sync. Run bun run docs:write");
    process.exitCode = 1;
  }
}
