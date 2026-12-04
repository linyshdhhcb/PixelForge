declare module "pixelbolt" {
  export function renderProject(recipe: unknown): {
    width: number;
    height: number;
    frames: { data: Uint8Array }[];
    warnings: unknown[];
  };
  export function encodePNG(data: Uint8Array, width: number, height: number): Uint8Array;
}
