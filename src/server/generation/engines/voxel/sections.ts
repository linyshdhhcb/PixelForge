import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import type { VoxelRecipe } from "@/contracts/voxel";
import { DomainFailure } from "@/server/errors";
import { compileVoxels } from "./grid";

export const drawing = z.strictObject({
  height: z.int().min(12).max(40),
  code: z.string().min(20).max(14000),
});
export type Drawing = z.infer<typeof drawing>;

// Only the bundled AST interpreter is executable. Model data travels via stdin.
export async function drawSections(input: Drawing, grid: 32 | 48, palette: string[], signal?: AbortSignal) {
  signal?.throwIfAborted();
  const program = drawing.parse(input);
  if (program.height > grid) throw new Error("Height exceeds grid");
  const file = fileURLToPath(new URL("./sections.py", import.meta.url));
  const raw = await new Promise<Buffer>((resolve, reject) => {
    const child = execFile(process.env.PIXELFORGE_SECTION_PYTHON ?? (process.platform === "win32" ? "python" : "python3"),
      ["-I","-S","-B","-X","utf8",file], {signal, windowsHide:true, timeout:8000, killSignal:"SIGKILL",
        maxBuffer:65536, encoding:"buffer", env:{SystemRoot:process.env.SystemRoot, PATH:process.env.PATH}},
      (err, out, stderr) => {
        if (!err) return resolve(out);
        if (signal?.aborted) return reject(signal.reason);
        if (err.code === "ENOENT") return reject(new DomainFailure("internal","Python 3.10+ required for voxel sections"));
        reject(new Error(stderr.toString().trim().slice(0,160) || "Drawing exceeded interpreter limits"));
      });
    child.stdin!.on("error",()=>{}).end(JSON.stringify({...program,palette}));
  });
  if (raw.length !== program.height * 1024) throw new Error("Invalid layer count");
  const recipe: VoxelRecipe = {version:"voxel-recipe/3",grid,palette,parts:[],slices:raw.toString("base64")};
  return {recipe,...compileVoxels(recipe)};
}
