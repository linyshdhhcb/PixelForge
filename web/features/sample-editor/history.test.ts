import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { png, pixels, tint } from "../project-workspace/agent/canvas/pixels";
import { SAMPLE_PNG, change, newHistory, readSample, redo, same, undo } from "./history";

const original = readFileSync(new URL("../../../demos/yimu-xiantian/assets/I003.png", import.meta.url));
const download = (data: Uint8ClampedArray) => Buffer.from(png(data, 32, 32), "base64");

test("the bundled sample matches I003.png and each opening has its own pixels", () => {
  assert.deepEqual(Buffer.from(SAMPLE_PNG, "base64"), original);
  const source = readSample();
  const first = newHistory(source);
  const second = newHistory(source);
  first.present.fill(0);
  assert(!same(first.present, second.present));
  assert.deepEqual(second.present, pixels(original, 32, 32));
  assert.deepEqual(source, readSample());
  assert.deepEqual(source, second.present);
  assert.equal(undo(first), first);
  assert.equal(redo(first), first);
});

test("bad PNG data, wrong dimensions and mismatched RGBA buffers are rejected", () => {
  assert.throws(() => readSample(new Uint8Array(0)));
  const invalid = Uint8Array.from(original);
  invalid[0] = 0;
  assert.throws(() => readSample(invalid));
  for (const [width, height] of [[16, 32], [32, 16]]) {
    const bytes = Buffer.from(png(new Uint8ClampedArray(width * height * 4), width, height), "base64");
    assert.throws(() => readSample(bytes), /unsupported_png/);
  }
  const session = newHistory(readSample());
  const truncated = session.present.slice(0, -1);
  assert(!same(session.present, truncated));
  assert.throws(() => change(session, truncated), /invalid_rgba/);
  assert.equal(session.past.length, 0);
});

test("both color tools change visible RGB only and PNG round-trips before and after undo", () => {
  const source = readSample();
  const start = newHistory(source);
  for (const mode of [1, 2]) {
    const next = tint(start.present, 32, [0, 0, 32, 32], mode);
    const edited = change(start, next);
    next.fill(0);
    const current = edited.present;
    let visible = 0, changed = 0;
    for (let i = 0; i < current.length; i += 4) {
      assert.equal(current[i + 3], source[i + 3]);
      if (!source[i + 3]) {
        assert(same(current.subarray(i, i + 4), source.subarray(i, i + 4)));
        continue;
      }
      visible++;
      if (!same(current.subarray(i, i + 3), source.subarray(i, i + 3))) changed++;
    }
    assert.equal(visible, 545);
    assert.equal(changed, visible);
    assert.deepEqual(pixels(download(current), 32, 32), current);
    assert.deepEqual(pixels(download(undo(edited).present), 32, 32), source);
    assert.deepEqual(start.present, source);
  }
});

test("undo and redo traverse edits, a no-op preserves redo, a different edit discards it", () => {
  const start = newHistory(readSample());
  const warm = change(start, tint(start.present, 32, [0, 0, 32, 32], 1));
  const both = change(warm, tint(warm.present, 32, [0, 0, 32, 32], 2));
  const previous = undo(both);
  const reset = undo(previous);
  assert.deepEqual(previous.present, warm.present);
  assert.deepEqual(reset.present, start.present);
  assert.deepEqual(redo(redo(reset)).present, both.present);
  assert.equal(change(previous, previous.present.slice()), previous);
  assert.deepEqual(redo(previous).present, both.present);
  const branch = change(previous, start.present);
  assert.equal(branch.future.length, 0);
  assert.equal(redo(branch), branch);
  assert.deepEqual(undo(branch).present, warm.present);
});

test("the editor keeps only the last 32 changes", () => {
  let session = newHistory(readSample());
  for (let i = 1; i <= 40; i++) {
    const next = session.present.slice();
    next[0] = i;
    session = change(session, next);
  }
  assert.equal(session.past.length, 32);
  for (let i = 0; i < 32; i++) session = undo(session);
  assert.equal(session.present[0], 8);
  assert.equal(undo(session), session);
  for (let i = 0; i < 32; i++) session = redo(session);
  assert.equal(session.present[0], 40);
  assert.equal(redo(session), session);
});
