import { SceneClip } from "@/contracts/scene-preview";
import {
  RecipeManifest,
  type RecipeItem,
  type RecipeInfo,
  type ImportResult,
  type DraftView,
} from "@/contracts/recipe-pack";
import type { ZipInput } from "@/lib/zip";
import type { Studio } from "../studio";
import {
  getAsset,
  getRevision,
  reviewRevision,
  createAsset,
  publishRevision,
  type PublishFile,
} from "../catalog/assets";
import { createProject } from "../catalog/projects";
import { assertDeliverableFile } from "../catalog/library";
import { iso, newId } from "../util";
import { DomainFailure } from "../errors";
import { hash, official } from "./official";
import { archive, indexed, replay, verify } from "./codec";

export async function exportRecipe(ctx: Studio, p: string, id: string) {
  const { db } = ctx,
    { m } = await official();
  const allow = new Map(m.revisions.filter((r) => r.project === p).map((r) => [r.id, r.files]));
  const imported = db.get("SELECT 1 FROM recipe_imports WHERE project_id=:p", { p });
  const items: RecipeItem[] = [],
    files: ZipInput[] = [],
    seen = new Map<string, RecipeItem>(),
    visiting = new Set<string>();
  let count = 0;
  async function add(r: string): Promise<RecipeItem> {
    const prior = seen.get(r);
    if (prior) return prior;
    if (visiting.has(r) || ++count > 32) throw new DomainFailure("validation_failed", "Invalid dependency graph.");
    visiting.add(r);
    const rev = getRevision(db, p, r),
      asset = getAsset(db, p, rev.assetId);
    const t = rev.technicalReport as { recipeImport?: string; engineVersion?: string; spec?: { form?: string } } | null;
    const authorized = allow.get(r);
    if (!(
      (authorized && authorized.length === rev.files.length && rev.files.every((f) => authorized.includes(f.sha256))) ||
      (imported &&
        t?.recipeImport &&
        db.get("SELECT 1 FROM recipe_imports WHERE project_id=:p AND digest=:d", { p, d: t.recipeImport }))
    ))
      throw new DomainFailure("validation_failed", "No redistribution grant for this revision.");
    const f = rev.files.find((f) => f.role === "normalized" && f.mime === "image/png");
    if (!f) throw new DomainFailure("capability_missing", "No PNG representation.");
    assertDeliverableFile(db, p, f.id);
    const dependencies: RecipeItem["dependencies"] = [];
    for (const edge of db.all<{ target: string }>(
      "SELECT DISTINCT to_revision_id target FROM revision_edges WHERE project_id=:p AND from_revision_id=:r ORDER BY target",
      { p, r },
    )) {
      const ref = await add(edge.target);
      dependencies.push({ key: ref.key, pixels: ref.pixels });
    }
    const bytes = await ctx.blobs.read(f.sha256);
    if (hash(bytes) !== f.sha256) throw new DomainFailure("storage_failed", "Damaged source.");
    const { runs, ...image } = indexed(bytes),
      png = replay(image, runs),
      key = "r" + items.length;
    let frames: RecipeItem["frames"] = [],
      playback: RecipeItem["playback"] = "still";
    if (t?.spec?.form === "clip") {
      const meta = rev.files.find((f) => f.role === "metadata");
      if (!meta) throw new DomainFailure("validation_failed", "Missing frame metadata.");
      const raw = await ctx.blobs.read(meta.sha256);
      if (hash(raw) !== meta.sha256) throw new DomainFailure("storage_failed", "Damaged metadata.");
      const motion = SceneClip.parse(JSON.parse(new TextDecoder().decode(raw))).preview;
      frames = motion.frames.map(({ rect, durationMs }) => ({ rect, durationMs }));
      playback = motion.playback;
    }
    const item = {
      key,
      name: asset.name,
      origin: t?.engineVersion ?? "indexed-rgba/1",
      width: image.width,
      height: image.height,
      frames,
      playback,
      source: f.sha256,
      pixels: image.pixels,
      preview: hash(png),
      runs: hash(runs),
      colors: image.colors,
      dependencies,
    };
    items.push(item);
    seen.set(r, item);
    visiting.delete(r);
    files.push(
      { path: key + ".rle", bytes: runs, compress: true },
      { path: key + ".png", bytes: png, compress: false },
    );
    return item;
  }
  const root = await add(id);
  const manifest = RecipeManifest.safeParse({
    version: "pixelforge-recipe/1",
    engine: "indexed-rgba/1",
    license: "MIT",
    style: "pixel-art/nearest",
    root: root.key,
    items,
  });
  if (!manifest.success) throw new DomainFailure("validation_failed", "Unsupported recipe content.");
  const bytes = archive(manifest.data, files);
  const { digest } = verify(bytes);
  const first = root.frames[0]?.rect;
  const brief =
    "创作一件「" +
    root.name +
    "」的全新像素素材，" +
    (first ? first[2] + "×" + first[3] : root.width + "×" + root.height) +
    " 像素，" +
    (first ? (root.playback === "loop" ? "无缝循环动画" : "单次播放动画") : "静态图") +
    "，透明背景，轮廓清晰。参考色 " +
    root.colors
      .filter((c) => c.slice(-2) !== "00")
      .slice(0, 8)
      .map((c) => c.slice(0, 7))
      .join("、") +
    "。";
  const info: RecipeInfo = { manifest: manifest.data, digest, brief, replay: "offline", native: false };
  return { bytes, info };
}

async function store(ctx: Studio, bytes: Uint8Array, image?: RecipeItem): Promise<PublishFile> {
  const { sha256 } = await ctx.blobs.putBytes(bytes);
  return {
    fileKey: image ? "prop" : "metadata",
    role: image ? "normalized" : "metadata",
    idx: 0,
    blob: {
      sha256,
      bytes: bytes.length,
      mime: image ? "image/png" : "application/json",
      modality: image ? "raster" : "data",
      metadata: image ? { width: image.width, height: image.height } : {},
    },
  };
}
export async function importRecipe(ctx: Studio, bytes: Uint8Array): Promise<ImportResult> {
  if (process.env.PIXELFORGE_RECIPE_IMPORT === "0")
    throw new DomainFailure("capability_missing", "Recipe import disabled.");
  const { items, digest } = verify(bytes);
  const { db, clock } = ctx;
  const existing = () =>
    db.get<{ projectId: string }>("SELECT project_id projectId FROM recipe_imports WHERE digest=:digest", { digest });
  const current = existing();
  if (current) return { ...current, digest, created: false };
  const prepared: { item: RecipeItem; files: PublishFile[] }[] = [];
  for (const { item, png } of items) {
    const preview = item.frames.length
      ? {
          kind: "animation",
          playback: item.playback,
          frames: item.frames.map((f, i) => ({ name: "f" + (i + 1), ...f })),
        }
      : { kind: "still" };
    const meta = Buffer.from(
      JSON.stringify({
        version: 1,
        asset: item.key,
        engine: "indexed-rgba/1",
        size: [item.width, item.height],
        preview,
      }),
    );
    prepared.push({ item, files: [await store(ctx, png, item), await store(ctx, meta)] });
  }
  return db.transaction(() => {
    const other = existing();
    if (other) return { ...other, digest, created: false };
    const { id: projectId, activeStyleRevisionId } = createProject(db, clock, {
      name: ("配方 · " + items.at(-1)!.item.name).slice(0, 80),
    });
    const map = new Map<string, string>();
    for (const { item, files } of prepared) {
      const { width: w, height: h } = item;
      const asset = createAsset(db, clock, { projectId, family: "item", kind: "misc", name: item.name });
      const rev = publishRevision(db, clock, {
        projectId,
        assetId: asset.id,
        origin: "import",
        styleRevisionId: activeStyleRevisionId,
        technicalReport: {
          recipeImport: digest,
          engineVersion: "indexed-rgba/1",
          spec: { form: item.frames.length ? "clip" : "still", name: item.name, profile: "prop" },
        },
        payload: {
          itemKey: "art-" + item.key,
          representations: [
            {
              role: "world",
              state: "default",
              fileId: "prop",
              rect: [0, 0, w, h],
              sourceOffset: [0, 0],
              logicalSize: [w, h],
              pivot: [Math.floor(w / 2), h - 1],
            },
          ],
        },
        files,
        edges: item.dependencies.map((dep, ordinal) => ({
          role: "production-input",
          ordinal,
          runtime: false,
          toRevisionId: map.get(dep.key)!,
        })),
      });
      reviewRevision(db, clock, {
        projectId,
        assetId: asset.id,
        revisionId: rev.id,
        decision: "approve",
        reason: null,
        expectedActiveRevisionId: null,
      });
      map.set(item.key, rev.id);
    }
    db.run("INSERT INTO recipe_imports VALUES (:digest,:projectId,:now)", { digest, projectId, now: iso(clock.now()) });
    return { projectId, digest, created: true };
  });
}

export async function copyDraft(ctx: Studio, projectId: string, revisionId: string): Promise<DraftView> {
  const { info } = await exportRecipe(ctx, projectId, revisionId);
  const draftId = newId("draft"),
    request = info.brief;
  ctx.db.run("INSERT INTO recipe_drafts VALUES(:draftId,:projectId,:revisionId,:request,:now)", {
    draftId,
    projectId,
    revisionId,
    request,
    now: iso(ctx.clock.now()),
  });
  return { draftId, projectId, revisionId, request };
}
