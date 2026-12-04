import { z } from "zod";
import { checkUnique, DurationMs, GridPoint, gridPointInside, Id, NonNegInt, Offset, PosInt, Rect, rectFits, Size, Slug } from "./common";
import { EffectStage } from "./asset-plan";

/**
 * VFX e itens (02a §formato portátil, 04 §VFX, 01 §famílias).
 * `sourceOffset` posiciona a região recortada dentro da célula lógica original;
 * a composição usa a célula lógica mesmo com trimming.
 */

export const SequenceFrame = z
  .strictObject({
    frameId: Id,
    /** `null` com `rect: null` declara quadro vazio intencional. */
    fileId: Id.nullable(),
    rect: Rect.nullable(),
    sourceOffset: Offset,
    durationMs: DurationMs,
  })
  .superRefine((frame, ctx) => {
    if ((frame.fileId === null) !== (frame.rect === null)) {
      ctx.addIssue({ code: "custom", message: "fileId e rect devem ser ambos nulos (quadro vazio) ou ambos preenchidos" });
    }
  });
export type SequenceFrame = z.infer<typeof SequenceFrame>;

export const BlendMode = z.enum(["normal", "additive", "multiply", "screen"]);

export const VfxPayload = z
  .strictObject({
    logicalSize: Size,
    /** Pivô de emissão, ponto da grade lógica. */
    pivot: GridPoint,
    loop: z.boolean(),
    blendMode: BlendMode,
    /** Política de alfa; VFX pode preservar alfa parcial. */
    alpha: z.enum(["binary", "partial"]).optional(),
    frames: z.array(SequenceFrame).min(1).max(256),
    stages: z.array(z.strictObject({
      stage: EffectStage, firstFrame: NonNegInt, frameCount: PosInt, durationMs: DurationMs, sourceRevisionId: Id.optional(),
    })).min(1).max(5).optional(),
    events: z.array(z.strictObject({ name: Slug, frameId: Id, atMs: NonNegInt })).max(32).optional(),
    attachments: z.record(Slug, GridPoint).optional(),
  })
  .superRefine((vfx, ctx) => {
    checkUnique(ctx, vfx.frames, (f) => f.frameId, "Frame", ["frames"]);
    if (!gridPointInside(vfx.pivot, vfx.logicalSize)) {
      ctx.addIssue({ code: "custom", message: "Pivô fora da célula", path: ["pivot"] });
    }
    vfx.frames.forEach((frame, i) => {
      if (frame.rect && !rectFits(frame.rect, frame.sourceOffset, vfx.logicalSize)) {
        ctx.addIssue({ code: "custom", message: "Frame não cabe na célula lógica", path: ["frames", i] });
      }
    });
    let cursor = 0;
    if (vfx.stages) {
      checkUnique(ctx, vfx.stages, (stage) => stage.stage, "Etapa", ["stages"]);
      vfx.stages.forEach((stage, i) => {
        const end = cursor + stage.frameCount;
        const duration = vfx.frames.slice(cursor, end).reduce((ms, frame) => ms + frame.durationMs, 0);
        if (stage.firstFrame !== cursor || end > vfx.frames.length || stage.durationMs !== duration) {
          ctx.addIssue({ code: "custom", message: "Stage does not match its frame range and duration", path: ["stages", i] });
        }
        cursor = end;
      });
      if (cursor !== vfx.frames.length) ctx.addIssue({ code: "custom", message: "Stages must cover all frames", path: ["stages"] });
    }
    let elapsed = 0;
    const starts = new Map(vfx.frames.map(frame => {
      const start = elapsed;
      elapsed += frame.durationMs;
      return [frame.frameId, start];
    }));
    vfx.events?.forEach((event, i) => {
      if (starts.get(event.frameId) !== event.atMs) {
        ctx.addIssue({ code: "custom", message: "Event is not aligned to its frame", path: ["events", i] });
      }
    });
    for (const [id, point] of Object.entries(vfx.attachments ?? {})) {
      if (!gridPointInside(point, vfx.logicalSize)) {
        ctx.addIssue({ code: "custom", message: "Attachment is outside the logical frame", path: ["attachments", id] });
      }
    }
  });
export type VfxPayload = z.infer<typeof VfxPayload>;

export const ItemRepresentation = z
  .strictObject({
    /** `icon` no inventário, `world` no chão do mapa. */
    role: z.enum(["icon", "world"]),
    /** Ex.: `default`, `full`, `empty`. */
    state: Slug,
    fileId: Id,
    rect: Rect,
    sourceOffset: Offset,
    logicalSize: Size,
    pivot: GridPoint,
  })
  .superRefine((rep, ctx) => {
    if (!rectFits(rep.rect, rep.sourceOffset, rep.logicalSize)) {
      ctx.addIssue({ code: "custom", message: "Imagem não cabe no tamanho lógico", path: ["rect"] });
    }
    if (!gridPointInside(rep.pivot, rep.logicalSize)) {
      ctx.addIssue({ code: "custom", message: "Pivô fora do tamanho lógico", path: ["pivot"] });
    }
  });

export const ItemPayload = z
  .strictObject({
    /** Mesmo ID de item liga ícone, representação no chão e peça equipada. */
    itemKey: Slug,
    representations: z.array(ItemRepresentation).min(1),
  })
  .superRefine((item, ctx) => {
    checkUnique(ctx, item.representations, (r) => `${r.role}/${r.state}`, "Representação", ["representations"]);
  });
export type ItemPayload = z.infer<typeof ItemPayload>;
