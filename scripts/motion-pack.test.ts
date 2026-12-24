import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadMotionPack } from "./motion-pack";

test("custom motion manifests require complete banks and valid sheet dimensions", async () => {
  const dir = await mkdtemp(join(tmpdir(), "pf-pack-"));
  try {
    const file = join(dir, "manifest.json");
    await Bun.write(join(dir, "strip.png"), Bun.file("demos/yimu-xiantian/assets/down.png"));
    const clips = ["N","E","S","W","NE","SE","SW","NW"].flatMap(direction =>
      ["walk","idle"].map(action => ({ direction, action, file: "strip.png", pivot: [16,30],
        frames: [{ name: "start", rect: [0,0,32,32], durationMs: 120 }] })));
    async function load(count: number) {
      await Bun.write(file, JSON.stringify({ version: "preview/1", clips: clips.slice(0,count) }));
      return loadMotionPack(file);
    }
    expect((await load(8)).directions).toBe(4);
    expect((await load(16)).directions).toBe(8);
    await expect(load(15)).rejects.toThrow("Missing");
    clips[0]!.frames[0]!.rect[2] = 129;
    await expect(load(8)).rejects.toThrow("outside raster");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
