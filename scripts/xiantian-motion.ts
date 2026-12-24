import { readPngInfo } from "@/lib/media/png";
import { rasterIR } from "@/contracts/asset-ir";
import { compileMotion, type MotionInput } from "@/domain/production/motion-set";

export async function xiantianMotion() {
  const sheets: Record<string, string> = {};
  const inputs: MotionInput[] = [];
  for (const [direction, file] of [["N","up"],["S","down"],["E","right"],["W","left"],["S","idle"]] as const) {
    const png = await Bun.file(new URL("../demos/yimu-xiantian/assets/" + file + ".png", import.meta.url)).bytes();
    const info = readPngInfo(png);
    if (!info || info.width !== 128 || info.height !== 32) throw new Error("Expected a four-frame strip: " + file);
    const hash = new Bun.CryptoHasher("sha256").update(png).digest("hex");
    sheets[hash] = "data:image/png;base64," + Buffer.from(png).toString("base64");
    const idle = file === "idle";
    const frames = Array.from({ length: 4 }, (_, i) => ({
      name: file + i, rect: [i * 32, 0, 32, 32] as [number,number,number,number], durationMs: idle ? 330 : 125,
    }));
    const raster = rasterIR({ width: 128, height: 32, pivot: [16,30], preview: { kind: "animation", frames } }, hash);
    // The original game applies offsets at 1.5x scale.
    const anchors = frames.map((_, i): [number,number] => [
      16 - (file === "down" ? (i < 2 ? 1 : -1) / 1.5 : 0),
      30 - (file === "up" ? (i % 2 ? 3 : 1) : file === "down" ? 1 : 0) / 1.5,
    ]);
    inputs.push({ action: idle ? "idle" : "walk", direction, raster, anchors });
    if (!idle && direction !== "S") inputs.push({ action: "idle", direction, anchors: [anchors[1]!],
      raster: { ...raster, preview: { kind: "animation", frames: [frames[1]!] } } });
  }
  return { motion: compileMotion(inputs), sheets };
}
