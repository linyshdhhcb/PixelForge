import { z } from "zod";
import { Id } from "@/contracts/common";
import { VfxPayload } from "@/contracts/vfx-item";
import { PIXEL_PROJECT_BYTES, MAX_EFFECT_FRAMES, isCustomStage, validEffectTrack, type EffectTrack, type PixelProjectRead } from "@/contracts/pixel-project";
import { getDraft, saveDraft } from "../catalog/catalog";
import { DomainFailure } from "../errors";
import type { Studio } from "../studio";
import { availableImage, outputFor, sourceFor } from "./workspace-revisions";

const source = z.strictObject({
  sourceRevisionId: Id,
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  frame: z.int().nonnegative().optional(),
});
export const PixelQuery = source.extend({ frame: z.coerce.number().int().nonnegative().optional() });
export const PixelWrite = source.extend({
  expectedVersion: z.int().nonnegative(),
  document: z.string().min(1).max(PIXEL_PROJECT_BYTES),
});
type Source = z.infer<typeof source>;

const index = z.int().nonnegative();
const documentSchema = z.strictObject({
  v: z.literal(1), w: z.int().positive(), h: z.int().positive(),
  frame: index, layer: index, fps: z.int().min(1).max(30),
  effect: z.custom<EffectTrack>(value=>validEffectTrack(value,(value as EffectTrack)?.frames?.length)).optional(),
  durations: z.array(z.int().min(1).max(60000)).max(MAX_EFFECT_FRAMES).optional(),
  layers: z.array(z.strictObject({
    name: z.string().max(32), visible: z.boolean(), opacity: z.int().min(0).max(100),
    cells: z.array(z.string()).min(1).max(MAX_EFFECT_FRAMES),
  })).min(1).max(16),
});

function invalid(): never {
  throw new DomainFailure("validation_failed", "Invalid pixel project or source dimensions.");
}

function effectSource(payload: unknown): EffectTrack | undefined {
  const parsed=VfxPayload.safeParse(payload);
  if(!parsed.success || !parsed.data.stages?.length)return;
  const {stages,frames,events,loop}=parsed.data;
  return { playback:loop?"loop":"once", frames:stages.flatMap(stage=>
    frames.slice(stage.firstFrame,stage.firstFrame+stage.frameCount).map(({frameId})=>({
      id:frameId,stage:stage.stage,events:events?.filter(e=>e.frameId===frameId).map(e=>e.name)??[]
    }))) };
}

function checkTrack(original:EffectTrack|undefined, track:EffectTrack|undefined, n:number) {
  if(!original){
    if(track||n>64)invalid();
    return;
  }
  if(!track||track.frames.length!==n||track.playback!==original.playback)invalid();
  const native=new Set(original.frames.map(f=>f.stage));
  const ids=new Set(original.frames.map(f=>f.id));
  for(const frame of track.frames){
    if(!native.has(frame.stage)&&!isCustomStage(frame.stage))invalid();
    if(!ids.has(frame.id)&&!/^pf-[a-f0-9-]{36}$/.test(frame.id))invalid();
  }
}

function validateDocument(text: string, w: number, h: number, effect?:EffectTrack) {
  let raw;
  try { raw = JSON.parse(text); } catch { return invalid(); }
  // Reject excessive lists before walking each value in the schema.
  if (!Array.isArray(raw?.layers) || raw.layers.length > 16 || raw.durations?.length > MAX_EFFECT_FRAMES ||
      raw.layers.some((l: unknown) => !Array.isArray((l as {cells?: unknown})?.cells) ||
        (l as {cells: unknown[]}).cells.length > MAX_EFFECT_FRAMES)) invalid();
  const result = documentSchema.safeParse(raw);
  if (!result.success) invalid();
  const b = result.data, n = b.layers[0]!.cells.length, size = w * h * 4;
  if (w !== b.w || h !== b.h || b.frame >= n || b.layer >= b.layers.length ||
      (b.durations && b.durations.length !== n) || size * n * b.layers.length > 16 * 1024 * 1024) invalid();
  checkTrack(effect,b.effect,n);
  for (const layer of b.layers) {
    if (layer.cells.length !== n) invalid();
    for (const cell of layer.cells) {
      if (cell.length !== 4 * Math.ceil(size / 3)) invalid();
      const bytes = Buffer.from(cell, "base64");
      if (bytes.length !== size || bytes.toString("base64") !== cell) invalid();
    }
  }
  return { document: JSON.stringify(b), frames: n, book: b };
}

function target(studio: Studio, projectId: string, assetId: string, input: Source) {
  const revision = sourceFor(studio.db, projectId, assetId, input.sourceRevisionId);
  const { frame, width, height } = availableImage(revision);
  if (input.sha256 !== frame.sha256) invalid();
  let w = width, h = height;
  if (input.frame !== undefined) {
    const preview = outputFor(studio.db, projectId, revision)?.preview;
    const rect = preview?.kind === "animation" && preview.frames[input.frame]?.rect;
    if (!rect || rect[0] < 0 || rect[1] < 0 || rect[0]+rect[2] > width || rect[1]+rect[3] > height) invalid();
    w = rect[2]; h = rect[3];
  }
  if (!Number.isInteger(w) || !Number.isInteger(h) || w < 1 || h < 1 || w*h > 262144) invalid();
  const slot = JSON.stringify([revision.id, frame.sha256, input.frame ?? null]);
  const timeline = input.frame === undefined ? slot : JSON.stringify([revision.id, frame.sha256, "timeline", w, h]);
  const edit=(revision.technicalReport as {workspaceEdit?:{strategy?:string;effect?:EffectTrack}}|null)?.workspaceEdit;
  const snapshot=edit?.strategy==="pixel-animation"?edit.effect:undefined;
  if(snapshot&&!validEffectTrack(snapshot,snapshot.frames?.length))invalid();
  const effect=snapshot??effectSource(revision.payload);
  if(effect&&input.frame===undefined)invalid();
  return { w, h, slot:effect?timeline:slot, timeline, effect };
}

// The asset owns a single version counter. Keep other frames and revisions intact.
const archive = z.strictObject({ kind: z.literal("pixel-project/1"), entries: z.record(z.string(), z.string()) });
function projects(studio: Studio, projectId: string, assetId: string) {
  const row = getDraft(studio.db, projectId, assetId);
  if (!row) return { version: 0, entries: {} as Record<string,string> };
  const parsed = archive.safeParse(row.payload);
  if (!parsed.success) throw new DomainFailure("revision_conflict", "Asset draft uses a different format.");
  return { version: row.version, entries: parsed.data.entries };
}

export function readPixelProject(studio: Studio, projectId: string, assetId: string, input: Source): PixelProjectRead {
  return studio.db.transaction(() => {
    const { slot, timeline, effect } = target(studio, projectId, assetId, input);
    const { version, entries } = projects(studio, projectId, assetId);
    return { version, ...(effect&&{effect}), document: entries[slot] ?? entries[timeline] ?? null };
  }, "deferred");
}

export function candidateProject(studio: Studio, projectId: string, assetId: string, input: z.infer<typeof PixelWrite>) {
  const { w, h, effect } = target(studio, projectId, assetId, input);
  const { document, frames, book } = validateDocument(input.document, w, h, effect);
  if (frames < 2 && !book.effect) invalid();
  const { version, entries } = projects(studio, projectId, assetId);
  if (version !== input.expectedVersion) throw new DomainFailure("revision_conflict", "Reload the newer project before saving.");
  checkSize(entries, document);
  return { book, attach(revision: string, hash: string) {
    entries[JSON.stringify([revision, hash, "timeline", w, h])] = document;
    return saveDraft(studio.db, studio.clock, { projectId, assetId, expectedVersion: version,
      payload: { kind: "pixel-project/1", entries } }).version;
  }};
}

function checkSize(entries: Record<string,string>, extra = "") {
  if (Object.values(entries).reduce((n,s)=>n+Buffer.byteLength(s),Buffer.byteLength(extra)) > 2*PIXEL_PROJECT_BYTES) {
    throw new DomainFailure("validation_failed", "Asset draft storage limit exceeded.");
  }
}

export function writePixelProject(studio: Studio, projectId: string, assetId: string, input: z.infer<typeof PixelWrite>) {
  const { w, h, slot, timeline, effect } = target(studio, projectId, assetId, input);
  const { document, frames } = validateDocument(input.document, w, h, effect);
  const { version, entries } = projects(studio, projectId, assetId);
  if (version !== input.expectedVersion) throw new DomainFailure("revision_conflict", "Reload the newer project before saving.");
  // Standalone frame edits remain independent. A timeline can be reopened from
  // any equal-sized frame that does not already own a separate draft.
  if (slot !== timeline && frames > 1 && !entries[timeline]) {
    entries[timeline] = document;
    delete entries[slot];
  } else if (entries[timeline] && !entries[slot]) {
    entries[timeline] = document;
  } else {
    entries[slot] = document;
  }
  checkSize(entries);
  return studio.db.transaction(() => {
    target(studio, projectId, assetId, input);
    const saved = saveDraft(studio.db, studio.clock, { projectId, assetId, expectedVersion: version,
      payload: { kind: "pixel-project/1", entries } });
    return { version: saved.version };
  });
}
