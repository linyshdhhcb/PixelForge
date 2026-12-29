import { expect, test } from "bun:test";
import { trialActive, withQualityTrial } from "@/server/generation/engines/review/trial";
import { highlight, replayCreationReview, reviewCreation, reviewFixture, voxelReviewFixture, type ReviewOrder } from "./creation-review";

const feedback = { slotId: "slot", reply: highlight };
const kept = (reason: string, attempts: 0 | 1 = 0) => ({ status: "kept", reason, attempts } as const);
const failed = (reason: string) => ({ status: "failed", reason, attempts: 0 } as const);

function buttons() {
  const states = ["normal", "hover", "disabled"] as const;
  const order: ReviewOrder = { requiredStates: [...states], slots: [], outputs: [] };
  for (const state of states) {
    const { slots: [slot], outputs: [file] } = reviewFixture();
    slot!.spec.variant = { key: state, label: state, state };
    order.slots.push({ ...slot!, id: state, revisionId: "rev-" + state });
    order.outputs.push({ ...file!, slotId: state, revisionId: "rev-" + state, state });
  }
  return order;
}

test("I04 shape: missing planned states, missing files or duplicate deliveries fail before any review", async () => {
  let calls = 0;
  const options = { slotId: "normal", reply: () => { calls++; return undefined; } };
  const order = buttons();
  expect(await reviewCreation(order)).toMatchObject(kept("disabled"));
  order.outputs.pop();
  expect(await reviewCreation(order, options)).toEqual(failed("missing_slot"));
  order.slots.pop();
  expect(await reviewCreation(order, options)).toEqual(failed("missing_state"));
  const duplicate = buttons();
  duplicate.outputs[2] = { ...duplicate.outputs[0]!, revisionId: "rev-disabled" };
  expect(await reviewCreation(duplicate, options)).toEqual(failed("missing_slot"));
  const swapped = buttons();
  swapped.outputs[1]!.state = "normal";
  expect(await reviewCreation(swapped, options)).toEqual(failed("missing_state"));
  const missing = buttons();
  missing.slots[2]!.requiredFiles = ["prop", "metadata"];
  expect(await reviewCreation(missing, options)).toEqual(failed("delivery"));
  const damaged = buttons();
  damaged.outputs[2]!.image.png = damaged.outputs[2]!.image.png.slice(0, 40);
  expect(await reviewCreation(damaged, options)).toEqual(failed("delivery"));
  expect(calls).toBe(0);
});

test("an unrelated revision or renderer cannot pass as the frozen output", async () => {
  for (const field of ["revisionId", "version"] as const) {
    const order = reviewFixture();
    order.outputs[0]![field] = "unrelated";
    expect(await reviewCreation(order, feedback)).toEqual(failed("revision"));
  }
  const other = reviewFixture();
  other.outputs[0]!.draft!.drawing.pivot.x = 2;
  expect(await reviewCreation(other, feedback)).toMatchObject(kept("draft_mismatch"));
});

test("source, slot, revision, evidence PNG and image challenge must all match", async () => {
  const switching = reviewFixture();
  const pending = reviewCreation(switching, feedback);
  switching.slots[0]!.revisionId = "new";
  switching.outputs[0]!.revisionId = "new";
  expect(await pending).toMatchObject(kept("stale"));
  const order = buttons();
  let captured = "";
  await reviewCreation(order, { slotId: "normal", reply: sheet => { captured = sheet.binding; return undefined; } });
  expect(captured).toHaveLength(64);
  expect(await reviewCreation(order, { slotId: "hover", reply: sheet =>
    ({ ...highlight(sheet), binding: captured }) })).toMatchObject(kept("wrong_evidence"));
  expect(await reviewCreation(order, { slotId: "normal", reply: sheet =>
    ({ ...highlight(sheet), png: order.outputs[0]!.image.png }) })).toMatchObject(kept("wrong_evidence"));
  expect(await reviewCreation(order, { slotId: "normal", reply: sheet =>
    highlight({ ...sheet, challenge: "unseen" }) })).toMatchObject(kept("invalid_feedback"));
  expect(await reviewCreation(order, { slotId: "normal", reply: sheet => {
    order.slots[0]!.revisionId = "replaced";
    order.outputs[0]!.revisionId = "replaced";
    return highlight(sheet);
  } })).toMatchObject(kept("stale"));
});

test("one bounded rerender changes the selected digest, retains the valid original and cannot be retried", async () => {
  const order = reviewFixture(), original = structuredClone(order);
  let calls = 0;
  const options = { slotId: "slot", reply: (sheet: Parameters<typeof highlight>[0]) => { calls++; return highlight(sheet); } };
  const first = await reviewCreation(order, options);
  expect(first).toMatchObject({ status: "applied", reason: "verified", attempts: 1 });
  expect(first.originalDigest).toHaveLength(64);
  expect(first.selectedDigest).not.toBe(first.originalDigest);
  const second = await reviewCreation(order, { ...options, attempted: first.attempts > 0 });
  expect(second).toMatchObject(kept("attempt_limit"));
  expect(second.originalDigest).toBe(first.originalDigest);
  expect(second.selectedDigest).toBe(first.originalDigest);
  expect(calls).toBe(1);
  expect(order).toEqual(original);
});

test("locked parts, no measurable gain and dropped sidecars preserve the first delivery", async () => {
  const order = reviewFixture();
  order.slots[0]!.lockedParts = ["face"];
  expect(await reviewCreation(order, feedback)).toMatchObject(kept("protected"));
  order.slots[0]!.lockedParts = [];
  order.slots[0]!.spec.palette.policy = "strict";
  order.slots[0]!.spec.palette.colors = ["#404359", "#edb433"];
  expect(await reviewCreation(order, feedback)).toMatchObject(kept("no_gain"));
  const extra = reviewFixture();
  extra.outputs[0]!.image.metadata = { required: "anchor" };
  extra.slots[0]!.requiredFiles = ["prop", "metadata"];
  const result = await reviewCreation(extra, feedback);
  expect(result).toMatchObject(kept("delivery", 1));
  expect(result.selectedDigest).toBe(result.originalDigest);
});

test("no proof, a failed fixture or a timeout cannot mutate a valid source", async () => {
  const order = reviewFixture();
  const signal = new AbortController();
  const absent = await reviewCreation(order, { slotId: "slot", reply: () => undefined });
  expect(absent).toMatchObject(kept("no_evidence"));
  const error = await reviewCreation(order, { slotId: "slot", reply: () => { throw Error("no response"); } });
  expect(error).toMatchObject(kept("invalid_feedback"));
  const timeout = await reviewCreation(order, { slotId: "slot", signal: signal.signal, reply: sheet => {
    signal.abort(new DOMException("deadline", "TimeoutError"));
    return highlight(sheet);
  } });
  expect(timeout).toMatchObject(kept("timeout"));
  expect(timeout.selectedDigest).toBe(absent.originalDigest);
  expect(error.selectedDigest).toBe(absent.originalDigest);
});

test("a complete voxel delivery is read-only. Missing models invalidate the entire order", async () => {
  const order = await voxelReviewFixture();
  let calls = 0;
  const options = { slotId: "slot", reply: () => { calls++; return undefined; } };
  const result = await reviewCreation(order, options);
  expect(result).toMatchObject(kept("unsupported"));
  expect(result.selectedDigest).toBe(result.originalDigest);
  order.outputs[0]!.image.modelFiles!.pop();
  expect(await reviewCreation(order, options)).toEqual(failed("delivery"));
  expect(calls).toBe(0);
});

test("disabled replay and an isolated historical trial cannot alter each other", async () => {
  const order = reviewFixture();
  const samples: Uint8Array[] = [];
  expect(trialActive()).toBe(false);
  const before = await reviewCreation(order);
  await withQualityTrial(samples, async () => {
    expect(trialActive()).toBe(true);
    expect(await reviewCreation(order, feedback)).toMatchObject(kept("other_trial"));
    expect(await reviewCreation(order)).toEqual(before);
  });
  expect(samples).toHaveLength(0);
  expect(trialActive()).toBe(false);
  expect(await reviewCreation(order)).toEqual(before);
  const replays = await replayCreationReview();
  expect(replays.filter(item => item.status === "applied").map(item => item.caseId)).toEqual(["once"]);
  expect(replays.find(item => item.caseId === "once")?.originalDigest).toBe(before.originalDigest);
  expect(trialActive()).toBe(false);
});
