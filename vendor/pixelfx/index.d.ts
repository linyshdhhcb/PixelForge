type Point = [number, number];
type Frame = { w: number; h: number; color: Uint32Array; light: Uint32Array };
type Options = Record<string, number | boolean | string[]>;
type Recipe = {
  meta: { size: Point; origin: Point; duration: number; loop: boolean; options: Options; actor?: number };
};
export const recipes: Record<"frost-nova" | "flame-pillar" | "spirit-flame" | "snow" | "hit-spark" | "shield-block" | "small-explosion", Recipe>;
export function createFrame(w: number, h: number): Frame;
export function clearFrame(frame: Frame): Frame;
export function composite<T extends Uint8Array | Uint8ClampedArray>(frame: Frame, output: T): T;
export function createFx(recipe: Recipe, options: Options): { update(dt: number): void; draw(frame: Frame): void };
