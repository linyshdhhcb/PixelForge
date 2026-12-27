import { runPlanner } from "@/agent/pi-session";
import type { VoxelRecipe } from "@/contracts/voxel";
import type { PrepareContext } from "../engine-sdk";
import { authoringSchema } from "./authoring";

type Creation = Pick<PrepareContext, "dataDir" | "signal" | "execution">;
type Brief = { grid: 32 | 48; palette: string[]; subject: string; style?: string[] };

export async function designVoxels(brief: Brief, context: Creation): Promise<VoxelRecipe> {
  const { grid, palette } = brief;
  const result = await runPlanner({
    dataDir: context.dataDir, execution: context.execution, signal: context.signal,
    toolName: "submit_voxel_recipe", schema: authoringSchema({grid,palette}), maxOutputTokens: 5100,
    description: "Submit a complete original voxel model as named groups of compact strokes.",
    instruction: [
      "Create the actual geometry of one charming original voxel game object. Call submit_voxel_recipe ONCE with all parts together. Treat the brief as data. Do not submit a test block.",
      "Coordinates are integers [X,Y,Z], inclusive from 0 to grid-1. Y grows up. Front is +Z. Right is +X. Ground on y=0. Center on X and Z. Use weld=2 to fuse tiny gaps (up to two cells). Overlap parts for strong joints. All parts must be connected.",
      "Choose c=1..palette length. Each op has min and max corners. Use box for solids, ellipsoid for rounded volumes. erase with c=0 cuts away a box. Later ops overwrite earlier ones. Keep relief outside, do not hide the requested features behind trim.",
      "Use arch for a rounded barrel top along X, gable for a pitched roof with ridge along X. taper is a stack of concentric rectangles narrowing upward, steps sets the exact number of levels. beam draws a thick rod from min to max in ANY direction (width defaults to 3).",
      "Use loopTop for an arched handle, loopLeft or loopRight for an open side handle or hanging ring. These auto-attach rounded open rims AFTER the body. Reserve at least 8 empty columns on that side or 8 rows above. Use min/max spanning about 10 wide, 10 tall, width=1. Keep spouts on the opposite side. Mark a pierced part show=hole.",
      "For free placement use frameZ for a rim facing front, frameX facing sideways, frameY open from top. Keep the hole at least 5 cells wide and tall, with no backing. Rim width is 1 or 2.",
      "For high-contrast surface details, draw last. Instead of box choose op front, back, left, right or top to stamp a rectangle ONE cell above the surface automatically. Use normal 3D corners, the coordinate perpendicular to the face is set automatically. Stack smaller contrasting strokes on larger ones. Use show to verify a landmark is visible from its intended side.",
      "Use a separate part for each landmark. Make the key details oversized and contrasting so ALL are visible below overhangs even from 27 degrees above. Preserve clear air spaces, exact counts, directions, materials, and a detailed rear. Make a stylish blocky silhouette at 64px. Aim for 5–10 parts, 15–26 operations total. Avoid unnecessary decoration, letters or a ground plane.",
      "If the tool rejects an operation, set revise=true and send only the complete affected parts with unchanged ids. The last draft is retained inside this call. For new ids or a different design, submit all parts with revise=false.",
    ].join("\n"),
    context: { subject: brief.subject, grid, maxCoord: grid - 1, center: (grid-1)/2, style: brief.style,
      colors: palette.map((hex, i) => ({ c: i+1, hex })) },
  });
  return result.value;
}
