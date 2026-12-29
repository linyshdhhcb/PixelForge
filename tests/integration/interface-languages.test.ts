import { expect, test } from "bun:test";
import ts from "typescript";
import { defineCopy, formatMessage, isLocale, languages, loadLocale, planLocale, preferredLocale, translator } from "../../web/shared/i18n/locale";

test("interface preferences use supported language tags without expanding the generation contract", () => {
  expect(preferredLocale("ko", ["es-MX"])).toBe("ko");
  const regions = { "pt-PT": "pt-BR", "zh-TW": "zh-CN", "ja-JP": "ja", "ko-KR": "ko", "ru-RU": "ru", "es-MX": "es" } as const;
  for (const [tag, locale] of Object.entries(regions)) {
    expect(preferredLocale(null, [tag])).toBe(locale);
  }
  for (const invalid of ["__proto__", "toString", "constructor", "../ru", "jp", ""]) {
    expect(isLocale(invalid)).toBe(false);
    expect(preferredLocale(invalid, ["fr-FR", "ja"])).toBe("ja");
  }
  expect(preferredLocale(null, ["fr"])).toBe("en");
  for (const locale of Object.keys(languages)) {
    if (isLocale(locale)) expect(planLocale(locale)).toBe(locale === "zh-CN" ? "zh-CN" : "en");
  }
});

test("each UI pack preserves keys, numeric slots, and nested copy", async () => {
  const labels = defineCopy({
    en: { name: "Home", items: ["Projects", "Create project"] },
    "zh-CN": { name: "首页", items: ["项目", "创建项目"] },
  });
  const slots = (text: string) => (text.match(/\{\d+\}/g) ?? []).sort().join();
  const packs = Object.keys(languages).filter(tag => tag !== "zh-CN" && tag !== "en");
  let baseline: string[] | undefined;
  for (const locale of packs) {
    if (!isLocale(locale)) throw new Error(locale);
    const dict: Record<string, string> = await Bun.file(`web/shared/i18n/${locale}.json`).json();
    const keys = Object.keys(dict).sort();
    baseline ??= keys;
    expect(keys).toEqual(baseline);
    const invalid = Object.entries(dict).filter(([key, text]) =>
      !text.trim() || slots(text) !== slots(key) || text.includes("\uFFFD"));
    expect(invalid).toEqual([]);
    await loadLocale(locale);
    const t = translator(locale);
    expect(labels[locale].items[1]).toBe(dict["Create project"]!);
    expect(t("首页", "Home")).toBe(dict.Home!);
    expect(t("未知", "constructor")).toBe("constructor");
    expect(t("未知", "Untranslated")).toBe("Untranslated");
    expect(formatMessage(t("第 {0} 帧", "Frame {0}"), "$1 {0}")).toContain("$1 {0}");
  }
});

// Check statically declared UI strings as well as parity across the five packs.
// The source language already supplies names such as API, Worker and format identifiers.
test("feature catalogs and inline messages have translations", async () => {
  const source = new Set<string>();
  function collect(node: ts.Node) {
    if (ts.isStringLiteralLike(node)) {
      if (/[a-zA-Z]/.test(node.text) && !["en", "Worker", "API"].includes(node.text)) source.add(node.text);
    } else if (ts.isObjectLiteralExpression(node)) {
      for (const prop of node.properties) if (ts.isPropertyAssignment(prop)) collect(prop.initializer);
    } else if (ts.isArrayLiteralExpression(node)) {
      for (const child of node.elements) collect(child);
    }
  }
  function visit(node: ts.Node) {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)) {
      const name = node.expression.text;
      const arg = node.arguments[name === "uiText" ? 2 : 1];
      if ((name === "t" || name === "uiText") && arg && ts.isStringLiteralLike(arg)) collect(arg);
      const catalog = node.arguments[0];
      if (name === "defineCopy" && catalog && ts.isObjectLiteralExpression(catalog)) {
        for (const prop of catalog.properties) {
          if (ts.isPropertyAssignment(prop) && prop.name.getText() === "en") collect(prop.initializer);
        }
      }
    }
    ts.forEachChild(node, visit);
  }
  for (const file of new Bun.Glob("web/{app,features,shared}/**/*.{ts,tsx}").scanSync(".")) {
    visit(ts.createSourceFile(file, await Bun.file(file).text(), ts.ScriptTarget.Latest, true));
  }
  const dict = await Bun.file("web/shared/i18n/ja.json").json();
  expect(source.size).toBeGreaterThan(1000);
  expect([...source].filter(key => !Object.hasOwn(dict, key))).toEqual([]);
});
