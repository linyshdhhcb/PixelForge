import { z } from "zod";
import { Id, Rect, GridPoint } from "./common";
export const SceneRequest = z.strictObject({
  setId: Id.optional(),
  candidate: z.literal("1").optional(),
  interaction: Id.optional(),
});
export const SceneTime = z.strictObject({ rect: Rect, durationMs: z.int().min(1).max(60000), name: z.string() });
export const SceneClip = z.object({
  preview: z.object({
    frames: z.array(SceneTime).min(1).max(512),
    kind: z.literal("animation"),
    playback: z.enum(["once", "loop"]),
  }),
  pivot: GridPoint.optional(),
});
export type Point = [number, number];
export type SceneSource = {
  revisionId: string;
  fileId: string;
  assetId: string;
  sha256: string;
  size: Point;
  title: string;
  planId?: string;
  slot: string;
};
export type SceneMotion = SceneSource & {
  frames: z.infer<typeof SceneTime>[];
  pivot: Point;
  playback: "once" | "loop";
};
export type Facing = "S" | "E" | "N" | "W";
export type Act = "idle" | "walk" | "cast";
export type SceneSnapshot = {
  version: "playback/1";
  projectId: string;
  setId: string;
  manifest: string;
  digest: string;
  layout: string;
  candidate: boolean;
  units: { time: "ms"; space: "px"; origin: "top-left" };
  versions: { id: string; current: boolean; candidate: boolean; number: number }[];
  board: SceneSource & {
    columns: number;
    rows: number;
    tile: number;
    blocked: Point[];
    entry: Point;
    goal: Point;
    road: number[];
    planes: [number, number, number, number][];
    shore: string;
  };
  objects: (SceneSource & { binding: string; offset: Point; foot: Point; occlusion: number; door: boolean })[];
  props: { id: string; name: string }[];
  interaction: SceneMotion & { at: Point; radius: number; divisor: number };
  spell: SceneMotion;
  moves: Record<`${Facing}-${Act}`, SceneMotion>;
  integrity: { checked: number; missing: 0 };
  events: { cast: number; interact: "nearby" };
};
