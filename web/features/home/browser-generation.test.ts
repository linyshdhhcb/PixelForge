import assert from "node:assert/strict";
import { test } from "node:test";
import { rasterize, retryableNames, retryPrompt } from "./browser-generation";
import { pixels, png } from "../project-workspace/agent/canvas/pixels";

const encode = (data: Uint8ClampedArray, size: number) => png(data, size, size);
const draw = (name: string, color = "#ffa828") =>
  ({ name, ops: [{ op: "pixel", x: 7, y: 8, color }] });
const render = (sprites: unknown[], retry?: string[]) =>
  rasterize(JSON.stringify({ sprites }), 32, retry, encode);

test("a bad drawing leaves the other sprites intact and only its name goes into the retry", async () => {
  const first = await render([draw("Bronze"), draw("白银币", "#ccc"), draw("Jade", "#00ff77")]);
  assert.deepEqual(first.failed, ["白银币"]);
  assert.deepEqual(first.sprites.map(item => item.name), ["Bronze", "Jade"]);
  const before = await render([draw("Bronze"), draw("Jade", "#00ff77")]);
  assert.deepEqual(first.sprites, before.sprites);
  const rgba = pixels(Buffer.from(first.sprites[1].png, "base64"), 32, 32);
  const pos = 4 * (8 * 32 + 7);
  assert.deepEqual([...rgba.slice(pos, pos + 4)], [0, 255, 119, 255]);
  const names = retryableNames(first.sprites, first.failed);
  assert.deepEqual(names, ["白银币"]);
  assert.match(retryPrompt(names), /白银币/);
  assert.doesNotMatch(retryPrompt(names), /Bronze|Jade|#ccc|ops/);
});

test("retry accepts only requested exact names once and retains missing and broken entries", async () => {
  const retry = ["银币", "Coin", "Ruby"];
  const next = await render([draw("Bronze"), draw("银币"), draw("银币"), draw("Ruby", "#ABC")], retry);
  assert.deepEqual(next.sprites.map(item => item.name), ["银币"]);
  assert.deepEqual(next.failed, ["Coin", "Ruby"]);
  assert.deepEqual((await render([draw("coin"), null], retry)).failed, retry);
  assert.deepEqual((await render([draw("Ruby"), draw("Coin")], next.failed)).failed, []);
});

test("missing, ambiguous or untrusted names do not start a targeted retry", async () => {
  const partial = await render([draw("Coin"), draw("coin", "bad"), null, { name: "银币", ops: [] }]);
  assert.deepEqual(partial.failed, ["coin", "Sprite 3", "银币"]);
  assert.deepEqual(retryableNames(partial.sprites, partial.failed), ["银币"]);
  const invalid = await render([null, {}, draw("银币", "#fff"), draw("银币", "bad")]);
  assert.deepEqual(invalid.sprites, []);
  assert.deepEqual(invalid.failed, ["Sprite 1", "Sprite 2", "银币", "银币"]);
  assert.deepEqual(retryableNames([], invalid.failed), []);
  for (const bad of [[], [" "], ["Coin", "Coin"], ["Sprite 2"], ["line\nbreak"], ["X".repeat(61)],
    ["A", "B", "C", "D", "E"]]) {
    assert.throws(() => retryPrompt(bad));
    await assert.rejects(render([draw("Coin")], bad));
  }
});

test("invalid envelopes fail as a whole while bad operations fail only the affected item", async () => {
  for (const text of ["invalid", "null", "{}", '{"sprites":[]}', '{"sprites":[1,2,3,4,5]}']) {
    await assert.rejects(rasterize(text, 32, undefined, encode));
  }
  const result = await render([draw("Good"), { name: "Null", ops: [null] },
    { name: "Too many", ops: Array(513).fill(draw("X").ops[0]) }, { name: "No ops" }]);
  assert.deepEqual(result.failed, ["Null", "Too many", "No ops"]);
  assert.deepEqual(result.sprites.map(item => item.name), ["Good"]);
});
