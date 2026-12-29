import { readFileSync, writeFileSync } from "node:fs";
import assert from "node:assert/strict";

const mode = process.argv[2];
assert(["--check", "--write"].includes(mode), "Expected --check or --write");
const read = file => readFileSync(file, "utf8").replaceAll("\r\n", "\n");
const { counts } = JSON.parse(read("starter/manifest.json"));
counts.static = counts.assets - counts.animated;

const languages = {
  en: "English",
  "zh-CN": "简体中文",
  ja: "日本語",
  ko: "한국어",
  es: "Español",
  "pt-BR": "Português (Brasil)",
  ru: "Русский",
};
const filename = lang => lang === "en" ? "README.md" : `README.${lang}.md`;
const links = Object.entries(languages).map(([lang, name]) => `[${name}](${filename(lang)})`);
const template = read("tools/readme/template.md.in").replace("@languages@", links.join(" · "));
const translations = JSON.parse(read("tools/readme/translations.json"));
const used = new Set();

// Translations may reorder placeholders, code and links. Local anchors vary by language.
const tokens = text => (text.match(/@\w+@|`[^`]+`|\]\(#|\]\((?!#)[^)]+\)/g) ?? []).sort();
function render(lang) {
  const localized = template.replace(/\{\{([^{}|\n]+)\|([^{}|\n]+)\}\}/g, (_, en, zh) => {
    used.add(en);
    const text = lang === "en" ? en : lang === "zh-CN" ? zh : translations[en]?.[lang];
    assert(typeof text === "string" && text.trim(), `Missing ${lang} translation for "${en}"`);
    assert(!/[\r\n|]/.test(text), `Invalid line break or table separator in ${lang} for "${en}"`);
    assert.deepEqual(tokens(text), tokens(en), `Check ${lang} placeholders, code and links in "${en}"`);
    return text;
  });
  assert(!/\{\{|\}\}/.test(localized), `Invalid template block in ${lang}`);
  const result = localized.replace(/@(\w+)@/g, (_, key) => {
    assert(Number.isSafeInteger(counts[key]) && counts[key] >= 0, key);
    return String(counts[key]);
  });

  // Section links use GitHub's lowercase, hyphenated fragments for our plain headings.
  const headings = new Set([...result.matchAll(/^##+ (.+)$/gm)].map(([, title]) =>
    title.toLowerCase().replace(/[^\p{L}\p{M}\p{N} _-]/gu, "").replaceAll(" ", "-")
  ));
  for (const [, id] of result.matchAll(/(?:href="|\]\()#([^")]+)/g)) {
    assert(headings.has(id), `Broken ${lang} section link #${id}`);
  }
  return result;
}

// Validate every language before overwriting any generated file.
const outputs = Object.keys(languages).map(lang => [filename(lang), render(lang)]);
for (const key of Object.keys(translations)) assert(used.has(key), `Unused translation for "${key}"`);
for (const [file, result] of outputs) {
  if (mode === "--write") writeFileSync(file, result);
  else if (read(file) !== result) {
    console.error(file + " is out of sync. Run bun run docs:write");
    process.exitCode = 1;
  }
}
