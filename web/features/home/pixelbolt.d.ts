declare module "pixelbolt/core" {
  export function renderProject(recipe: unknown): {
    frames: { data: Uint8Array }[];
  };
}
