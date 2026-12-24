import type { RasterIR } from "../../contracts/asset-ir";
import type { PlanDirection } from "../../contracts/asset-plan";
import type { z } from "zod";

export type Facing = z.infer<typeof PlanDirection>;
const compass: Facing[] = ["E","SE","S","SW","W","NW","N","NE"];

export interface MotionInput {
  action: string;
  direction: Facing;
  raster: RasterIR;
  anchors?: [number, number][];
}

/** World origin is the foot, +Y points down. Anchors are frame-local, never atlas coordinates. */
export function compileMotion(inputs: MotionInput[]) {
  const names = new Set<string>();
  if (!inputs.length) throw new Error("Empty motion set");
  const clips = inputs.map(({ action, direction, raster, anchors }) => {
    const key = action + "/" + direction;
    if (!action.trim() || !compass.includes(direction) || names.has(key)) throw new Error("Invalid or duplicate clip: " + key);
    names.add(key);
    const preview = raster.preview;
    if (preview?.kind !== "animation" || !preview.frames.length || (anchors && anchors.length !== preview.frames.length))
      throw new Error("Missing frames or anchors: " + key);
    let duration = 0;
    const frames = preview.frames.map(({ name, rect, durationMs }, i) => {
      const [x,y,w,h] = rect;
      const [ax,ay] = anchors?.[i] ?? raster.pivot;
      if (!durationMs || !Number.isSafeInteger(durationMs) || durationMs < 1 ||
          ![x,y,w,h].every(Number.isSafeInteger) || x < 0 || y < 0 || w <= 0 || h <= 0 ||
          x+w > raster.width || y+h > raster.height || ax === undefined || ay === undefined ||
          !Number.isFinite(ax) || !Number.isFinite(ay) || ax < 0 || ay < 0 || ax > w || ay > h)
        throw new Error("Invalid motion frame: " + key + "/" + i);
      duration += durationMs;
      return { name, x, y, w, h, ax, ay, end: duration };
    });
    return { action, direction, sha256: raster.sha256, playback: preview.playback ?? "loop", duration, frames };
  });
  return { version: "motion-set/1" as const, clips };
}

export type MotionSet = ReturnType<typeof compileMotion>;

export function facing(dx: number, dy: number, previous: Facing, directions: 4 | 8): Facing {
  if (!dx && !dy) return previous;
  if (directions === 4 && Math.abs(dx) === Math.abs(dy)) {
    const horizontal = dx > 0 ? "E" : "W";
    const vertical = dy > 0 ? "S" : "N";
    return previous === vertical ? vertical : horizontal;
  }
  const sector = Math.round(Math.atan2(dy, dx) * directions / (2 * Math.PI));
  return compass[((sector + directions) % directions) * (8 / directions)]!;
}

export function sampleMotion(clip: MotionSet["clips"][number], elapsed: number) {
  const time = Math.max(0, elapsed);
  const cursor = clip.playback === "once" ? time : time % clip.duration;
  return clip.frames.find(frame => cursor < frame.end) ?? clip.frames.at(-1)!;
}

export function movement(keys: Set<string>) {
  const dx=Number(keys.has("d"))-Number(keys.has("a"));
  const dy=Number(keys.has("s"))-Number(keys.has("w"));
  return {dx,dy,length:Math.hypot(dx,dy)};
}

export type ApprovedMotion = {identity:string;displayName?:string;revisionId?:string;fileId:string;clip:MotionSet["clips"][number]};

export type CharacterCard={
 identity:string;name:string;root:string;height:number;hand:string;costume?:string;
 features:{part:string;role:string;description:string;side:string}[];
 sources:{action:string;direction:string;revision:string;fileId:string}[];
};
