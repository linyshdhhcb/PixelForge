import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import type { AssetSpec } from "@/contracts/asset-plan";
import { isCatalogEdition, type CatalogEdition } from "./reference-edition";

interface Artwork {
  source: string;
  title: string;
  kind: string;
  actions: string[];
  facts: { elements?: string[]; frames?: number; clip?: [string, number]; [key: string]: unknown };
}

// Vocabulary maps briefs to ordinary search terms; none of these terms points to a particular file.
const chineseTerms: Record<string, string> = {
  风车: "windmill", 转动: "spin", 旋转: "spin", 望塔: "tower", 灯塔: "lighthouse", 瞭望塔: "tower",
  小屋: "cottage hut", 宝箱: "chest", 石龛: "shrine", 矿石: "ore", 晶洞: "geode", 水晶: "crystal",
  紫水晶: "amethyst", 石英: "quartz", 雪花: "snowflake", 蜂蜜: "honey", 滴落: "drip drop", 瀑布: "waterfall",
  雷电: "lightning", 闪电: "lightning", 火球: "fireball", 火焰: "flame fire", 烟雾: "smoke",
  蜡烛: "candle", 营火: "campfire", 火把: "torch", 灯笼: "lantern", 风灯: "lantern", 水波: "ripple wave",
  海岸: "shore", 草地: "meadow", 树木: "tree", 松树: "pine", 药水: "potion", 金币: "coin",
  骑士: "knight", 法师: "mage", 游侠: "ranger", 狐狸: "fox", 山雀: "bird", 海鸥: "gull",
  拍翅: "flap", 奔跑: "run", 行走: "walk", 待机: "idle", 挥剑: "swing", 眨眼: "blink",
  飞蛾: "moth", 螃蟹: "crab", 水母: "jelly", 拉面: "ramen", 飞船: "rocket", 火箭: "rocket",
  护盾: "shield", 爆炸: "explosion", 治疗: "healing", 法阵: "circle", 图书馆: "library", 天文台: "observatory",
};
const stop = new Set("a an the from of and on with for in by art json png gif webp pixel pixelbolt pixelforge default original test sprite asset assets static still clip animation animated frames icon game make transparent background small big side front top view examples showcase images docs gallery previews recipes review vendor demo".split(" "));

function words(text: string): Set<string> {
  const tokens = text.normalize("NFKC").toLowerCase().match(/[a-z][a-z0-9]*|[\p{Script=Han}]+/gu) ?? [];
  return new Set(tokens.filter(word => word.length > 1 && !stop.has(word)));
}
function queryWords(text: string) {
  const result = words(text);
  for (const [phrase, translation] of Object.entries(chineseTerms)) {
    if (text.includes(phrase)) for (const word of translation.split(" ")) result.add(word);
  }
  return result;
}

function searchable(art: Artwork) {
  const path = art.source.slice(art.source.indexOf(":") + 1).split("/");
  const filename = path.pop()!.split(".")[0]!;
  return { art, subject: words(filename + " " + art.title), actions: words(art.actions.join(" ")),
    folder: words(path.join(" ")), elements: words((art.facts.elements ?? []).join(" ")) };
}
const snapshots = new Map<CatalogEdition, { rows: ReturnType<typeof searchable>[]; frequency: Map<string, number> }>();
function catalog(edition: CatalogEdition) {
  if (!isCatalogEdition(edition)) throw new Error("Invalid artwork catalog edition");
  let snapshot = snapshots.get(edition);
  if (!snapshot) {
    const digest = edition.slice(-64);
    const file = new URL("../../resources/pixelbolt-art/library/catalog/" + digest + ".json", import.meta.url);
    const bytes = readFileSync(file);
    if (createHash("sha256").update(bytes).digest("hex") !== digest) throw new Error("Artwork catalog checksum mismatch");
    const entries: Artwork[] = JSON.parse(bytes.toString("utf8"));
    const rows = entries.map(searchable);
    const frequency = new Map<string, number>();
    for (const row of rows) for (const word of row.subject) frequency.set(word, (frequency.get(word) ?? 0) + 1);
    snapshot = { rows, frequency };
    snapshots.set(edition, snapshot);
  }
  return snapshot;
}

function overlaps(query: Set<string>, field: Set<string>) {
  let hits = 0;
  for (const word of query) if (field.has(word)) hits++;
  return hits;
}

export function searchArtLibrary(edition: CatalogEdition, spec: AssetSpec, keywords = ""): Artwork[] {
  const title = queryWords(keywords || (spec.name + " " + spec.key));
  const detail = queryWords(keywords || (spec.description + " " + (spec.production ?? "")));
  const action = queryWords(keywords || (spec.variant.action ?? ""));
  const ranked = [];
  const { rows, frequency } = catalog(edition);
  for (const { art, subject, actions, elements, folder } of rows) {
    const titleHits = overlaps(title, subject);
    const detailHits = overlaps(detail, subject);
    const actionHits = overlaps(action, actions);
    const componentHits = overlaps(title, elements);
    const folderHits = overlaps(title, folder);
    if (!(titleHits || detailHits || componentHits || actionHits || folderHits)) continue;
    let score = titleHits * 12 + detailHits * 5 + componentHits * 5 + actionHits * 5 + folderHits * 5;
    for (const term of title) if (subject.has(term)) score += Math.log(rows.length / frequency.get(term)!);
    if (spec.production === "building" && /-(fluid|fx)$/.test(art.kind)) score -= 6;
    if (!keywords && spec.form === "clip" && action.size && !actionHits && !overlaps(action, subject)) score -= 4;
    if (art.kind !== "preview") score += 2;
    if (art.kind.endsWith("-fx") && spec.profile === "effect") score += 2;
    if (art.kind.endsWith("-autotile") && spec.profile === "tile") score += 2;
    if (score >= 5) ranked.push({ art, score, identity: [...subject].sort().join(" ") });
  }
  ranked.sort((a, b) => b.score - a.score || a.art.source.localeCompare(b.art.source, "en"));
  const matches: Artwork[] = [];
  const used = new Set<string>();
  for (const item of ranked) {
    if (item.score < ranked[0]!.score * 0.6) break;
    if (used.has(item.identity)) continue;
    used.add(item.identity);
    matches.push(item.art);
    if (matches.length === 2) break;
  }
  return matches;
}

export function describeArtMatches(matches: Artwork[]) {
  return matches.map(art => JSON.stringify({ source: art.source, kind: art.kind,
    ...(art.actions.length && { actions: art.actions.slice(0, 8) }), ...art.facts,
    ...(Array.isArray(art.facts.firstImageValues) && { key: "first image/sheet thumbnail: . transparent, 0 dark to 4 light" }) })).join("\n");
}
