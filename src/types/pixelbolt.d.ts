declare module "pixelbolt" {
  export interface RenderedProject {
    width: number;
    height: number;
    frames: { name: string; duration: number; data: Uint8Array }[];
    warnings: unknown[];
  }
  export function renderProject(recipe: unknown): RenderedProject;
  export function encodePNG(data: Uint8Array, width: number, height: number): Uint8Array;
  export function buildAtlas(project: RenderedProject): {
    width: number;
    height: number;
    data: Uint8ClampedArray;
    metadata: { frames: Record<string, { frame: { x: number; y: number; w: number; h: number }; duration: number }> };
  };
  export function compileAutotile(source: unknown): {
    recipe: unknown; preview: unknown; warnings?: string[];
    metadata: { tiles?: number; corners?: string[]; seams: { joins: number; shape: number; texture: number } };
  };
  export function layoutText(text: string): { rows: string[]; width: number; height: number; top: number };
  export function hasGlyph(text: string): boolean;
}
