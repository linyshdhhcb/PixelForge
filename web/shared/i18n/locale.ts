export const languages = {
  "zh-CN": "简体中文",
  en: "English",
  ja: "日本語",
  ko: "한국어",
  es: "Español",
  "pt-BR": "Português (Brasil)",
  ru: "Русский",
} as const;

export type Locale = keyof typeof languages;
type ExtraLocale = Exclude<Locale, "zh-CN" | "en">;
type Dictionary = Readonly<Record<string, string>>;

export const languageKey = "pixelforge.language";
export const isLocale = (value: unknown): value is Locale =>
  typeof value === "string" && Object.hasOwn(languages, value);

export function preferredLocale(saved: string | null, preferences: readonly string[]): Locale {
  if (isLocale(saved)) return saved;
  for (const tag of preferences) {
    const base = tag.toLowerCase().split("-")[0];
    if (base === "pt") return "pt-BR";
    if (base === "zh") return "zh-CN";
    if (isLocale(base)) return base;
  }
  return "en";
}

// Plans and retries use the existing two-language API contract, independent of UI copy.
export function planLocale(locale: Locale): "zh-CN" | "en" {
  return locale === "zh-CN" ? "zh-CN" : "en";
}

const loaders = {
  ja: () => import("./ja.json"),
  ko: () => import("./ko.json"),
  es: () => import("./es.json"),
  "pt-BR": () => import("./pt-BR.json"),
  ru: () => import("./ru.json"),
} satisfies Record<ExtraLocale, () => Promise<{ default: Dictionary }>>;

// Load a pack before publishing the locale to React. Never derive an import path from storage.
const packs = new Map<Locale, Dictionary>();
export async function loadLocale(locale: Locale) {
  if (locale === "en" || locale === "zh-CN" || packs.has(locale)) return;
  const { default: dictionary } = await loaders[locale]();
  packs.set(locale, dictionary);
}

function lookup(dictionary: Dictionary | undefined, english: string) {
  return dictionary && Object.hasOwn(dictionary, english) ? dictionary[english] ?? english : english;
}

export function uiText(locale: Locale, chinese: string, english: string) {
  return locale === "zh-CN" ? chinese : lookup(packs.get(locale), english);
}

export function translator(locale: Locale) {
  return (chinese: string, english: string) => uiText(locale, chinese, english);
}

// A quick-edit draft can outlive the language in which it was entered.
export function matchesCommand(input: string, english: "Amber" | "Ice blue" | "Flip" | "Voxel slices") {
  const key = input.toLowerCase();
  for (const pack of packs.values()) {
    if (lookup(pack, english).toLowerCase() === key) return true;
  }
  return false;
}

// Insert values after translation so project names and user content never become lookup keys.
export function formatMessage(pattern: string, ...values: unknown[]) {
  return pattern.replace(/\{(\d+)\}/g, (_, index) => String(values[Number(index)]));
}

type Localized<T> = T extends string ? string :
  T extends (...args: never[]) => unknown ? T :
  { [K in keyof T]: K extends "locale" ? Locale : Localized<T[K]> };

function translateTree(value: unknown, pack: Dictionary): unknown {
  if (typeof value === "string") return lookup(pack, value);
  if (Array.isArray(value)) return value.map(item => translateTree(item, pack));
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, translateTree(item, pack)]));
  }
  return value;
}

// Existing feature catalogs keep their typed keys. Only materialize the selected language.
export function defineCopy<const T extends object>(
  base: { en: T; "zh-CN": Localized<T> },
  overrides?: (locale: ExtraLocale) => Partial<Localized<T>>,
): Record<Locale, Localized<T>> {
  const result = { ...base } as Record<Locale, Localized<T>>;
  for (const locale of Object.keys(loaders) as ExtraLocale[]) {
    let cached: Localized<T> | undefined;
    Object.defineProperty(result, locale, { enumerable: true, get() {
      const pack = packs.get(locale);
      if (!pack) return base.en;
      return cached ??= { ...translateTree(base.en, pack) as Localized<T>, ...overrides?.(locale) };
    } });
  }
  return result;
}
