import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { pixels, png } from "../project-workspace/agent/canvas/pixels";
import { decodeIdle, frameAt, idleClip, idleFrames } from "./frames";

const source = readFileSync(new URL("../../../demos/yimu-xiantian/assets/source/motion/idle.png", import.meta.url));

test("idle strip retains all original bytes, crops all four frames and exports the exact third frame", async () => {
  const { original, frames } = await decodeIdle(source);
  assert.deepEqual(Buffer.from(original, "base64"), source);
  const sheet = pixels(source, 128, 32);
  assert.equal(frames.length, 4);
  for (const [index, data] of frames.entries()) {
    assert.equal(data.length, 32 * 32 * 4);
    for (let row = 0; row < 32; row++) {
      const start = (row * 128 + 32 * index) * 4;
      assert.deepEqual(data.subarray(row * 128, (row + 1) * 128), sheet.subarray(start, start + 128));
    }
  }
  const third = frames[2];
  const copy = third.slice();
  copy.fill(0);
  assert.notDeepEqual(copy, third);
  const saved = Buffer.from(png(third, 32, 32), "base64");
  assert.deepEqual(pixels(saved, 32, 32), third);
});

test("idle strip loops at 1320 ms and catches up directly after a delayed tick", () => {
  assert.equal(idleClip().duration, 1320);
  for (let i = 0; i < 8; i++) {
    assert.deepEqual(frameAt(330 * i), { index: i % 4, remaining: 330 });
    assert.deepEqual(frameAt(330 * i + 329), { index: i % 4, remaining: 1 });
  }
  assert.deepEqual(frameAt(13200 + 745), { index: 2, remaining: 245 });
});

test("idle strip rejects unapproved content, wrong size, invalid timing and out-of-bounds frames", async () => {
  const damaged = Uint8Array.from(source);
  damaged[42] ^= 1;
  await assert.rejects(decodeIdle(damaged), /idle_digest/);
  await assert.rejects(decodeIdle(source.subarray(1)), /idle_size/);
  await assert.rejects(decodeIdle(new Uint8Array(source.length + 1)), /idle_size/);
  assert.throws(() => idleClip([]));
  assert.throws(() => idleClip(idleFrames.slice(1)));
  for (const durationMs of [0, -1, NaN, 331]) {
    assert.throws(() => idleClip(idleFrames.map(frame => ({ ...frame, durationMs }))));
  }
  const moved = structuredClone(idleFrames);
  moved[3].rect[0] = 97;
  assert.throws(() => idleClip(moved));
  moved[3].rect[0] = 64;
  assert.throws(() => idleClip(moved));
});
