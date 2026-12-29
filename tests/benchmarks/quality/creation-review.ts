import type { Graphic } from "@/contracts/asset-ir";
import type { AssetSpec, PlanSlot } from "@/contracts/asset-plan";
import { canonicalDigest } from "@/domain/canonical-json";
import { inspectFrames, readAtlas } from "@/lib/media/frame-quality";
import { assertRenderedDelivery } from "@/server/generation/delivery-integrity";
import { renderArticulated } from "@/server/generation/engines/motion/articulated";
import { checkDecision, digest, draftSchema, evidence, type Draft } from "@/server/generation/engines/review/evidence";
import { propose, verifyChange } from "@/server/generation/engines/review/patch";
import { trialActive } from "@/server/generation/engines/review/trial";
import { pixelArtwork } from "@/server/generation/engines/still-art/inspect";
import { renderVoxels } from "@/server/generation/engines/voxel/render";

type Slot = Pick<PlanSlot, "id" | "spec" | "engine"> & {
  revisionId: string; lockedParts?: string[]; requiredFiles?: string[];
};
type Delivery = {
  slotId: string; revisionId: string; version: string; state: string; image: Graphic; draft?: Draft;
};
export type ReviewOrder = {
  // Frozen independently of the planner. A missing state can already be missing from the plan.
  requiredStates: string[]; slots: Slot[]; outputs: Delivery[];
};
type Sheet = { binding: string; png: Uint8Array; challenge: string };
type Feedback = {
  slotId: string; signal?: AbortSignal; attempted?: boolean;
  // In-memory test fixture only. No provider, endpoint, subprocess or fallback inference path.
  reply: (sheet: Sheet) => { binding: string; png: Uint8Array; decision: unknown } | undefined;
};
type Receipt = {
  status: "failed" | "kept" | "applied"; reason: string; attempts: 0 | 1;
  originalDigest?: string; selectedDigest?: string;
};

function files(image: Graphic) {
  return [
    ["prop", digest(image.png)],
    ...(image.metadata ? [["metadata", canonicalDigest(image.metadata)]] : []),
    ...(image.auxiliary ?? []).map(file => [file.key, digest(file.png)]),
    ...(image.sourceFiles ?? []).map(file => [file.format, digest(file.bytes)]),
    ...(image.modelFiles ?? []).map(file => [file.format, digest(file.bytes)]),
  ];
}

function fingerprint(order: ReviewOrder) {
  return canonicalDigest({
    requiredStates: order.requiredStates, slots: order.slots,
    outputs: order.outputs.map(({ image, ...item }) => ({
      ...item, files: files(image), width: image.width, height: image.height, pivot: image.pivot, preview: image.preview,
    })),
  });
}

async function mismatch(order: ReviewOrder) {
  const { slots, outputs, requiredStates } = order;
  if (!slots.length || slots.some(slot => !slot.id || !slot.engine?.version || !slot.revisionId) ||
      new Set(slots.map(slot => slot.id)).size !== slots.length) return "plan";
  const planned = slots.map(slot => slot.spec.variant.state ?? slot.spec.variant.key);
  if (canonicalDigest(planned.sort()) !== canonicalDigest([...requiredStates].sort())) return "missing_state";
  if (outputs.length !== slots.length || new Set(outputs.map(item => item.revisionId)).size !== slots.length) return "missing_slot";
  for (const slot of slots) {
    const item = outputs.find(output => output.slotId === slot.id);
    if (!item) return "missing_slot";
    if (item.state !== (slot.spec.variant.state ?? slot.spec.variant.key)) return "missing_state";
    if (item.revisionId !== slot.revisionId || item.version !== slot.engine!.version) return "revision";
    const image = item.image;
    assertRenderedDelivery(slot, image);
    const inventory = files(image).map(([key]) => key);
    if (new Set(inventory).size !== inventory.length || slot.requiredFiles?.some(key => !inventory.includes(key))) return "delivery";
    if (slot.spec.form === "still" && (image.width !== slot.spec.size || image.height !== slot.spec.size)) return "delivery";
    for (const raster of [image, ...(image.auxiliary ?? [])]) {
      const atlas = await readAtlas(raster.png);
      const frames = raster === image && image.preview?.kind === "animation" ? image.preview.frames :
        "key" in raster && raster.key === "atlas" && slot.spec.production === "voxel-static"
          ? Array.from({ length: 8 }, (_, i) => ({ rect: [i * slot.spec.size, 0, slot.spec.size, slot.spec.size] }))
          : [{ rect: [0, 0, raster.width, raster.height] }];
      if (inspectFrames(atlas, frames).summary.empty.length) return "delivery";
    }
  }
}

async function render(draft: Draft, spec: AssetSpec, signal: AbortSignal): Promise<Graphic> {
  // No native runtime is supplied. These two routines rasterise the already-authored geometry locally.
  return "performance" in draft ? (await renderArticulated(spec, draft, "", signal)).graphic : pixelArtwork(draft, spec).graphic;
}

// Digest-only replay. Neither accepted patches nor checkpoints are published to a project.
export async function reviewCreation(order: ReviewOrder, feedback?: Feedback): Promise<Receipt> {
  const failed = (reason: string): Receipt => ({ status: "failed", reason, attempts: 0 });
  let originalDigest: string;
  let copy: ReviewOrder;
  try {
    // Snapshot before decoding. A caller may switch revisions during asynchronous image checks.
    copy = structuredClone(order);
    const issue = await mismatch(copy);
    if (issue) return failed(issue);
    originalDigest = fingerprint(copy);
  } catch { return failed("delivery"); }

  let attempts: 0 | 1 = 0;
  const keep = (reason: string): Receipt => ({ status: "kept", reason, attempts, originalDigest, selectedDigest: originalDigest });
  if (!feedback) return keep("disabled");
  if (trialActive()) return keep("other_trial");
  if (feedback.attempted) return keep("attempt_limit");
  const signal = feedback.signal ?? new AbortController().signal;
  const interrupted = () => signal.reason?.name === "TimeoutError" ? "timeout" : "interrupted";
  if (signal.aborted) return keep(interrupted());
  const slot = copy.slots.find(row => row.id === feedback.slotId);
  const item = copy.outputs.find(row => row.slotId === feedback.slotId);
  if (!slot || !item) return keep("unknown_slot");
  const { spec } = slot;
  if (spec.production === "voxel-static" || spec.voxel || slot.engine?.id !== "pixelbolt" ||
      !["still", "clip"].includes(spec.form) || item.image.catalog || item.image.riggedMotion) return keep("unsupported");
  if (!item.draft) return keep("no_draft");
  try {
    const draft = draftSchema.parse(item.draft);
    if (draft.engine !== slot.engine.id || ("performance" in draft) !== (spec.form === "clip")) return keep("unsupported");
    const source = item.image;
    const replay = await render(draft, spec, signal);
    if (digest(replay.png) !== digest(source.png) || canonicalDigest(replay.pivot) !== canonicalDigest(source.pivot) ||
        canonicalDigest(replay.preview ?? null) !== canonicalDigest(source.preview ?? null)) return keep("draft_mismatch");
    const proof = await evidence(source, draft, spec, item.version);
    const binding = canonicalDigest({ originalDigest, slotId: slot.id, revisionId: item.revisionId, request: proof.request });
    if (signal.aborted) return keep(interrupted());
    if (fingerprint(order) !== originalDigest) return keep("stale");
    const response = feedback.reply({ binding, challenge: proof.challenge, png: Uint8Array.from(proof.png) });
    if (signal.aborted) return keep(interrupted());
    if (fingerprint(order) !== originalDigest) return keep("stale");
    if (!response) return keep("no_evidence");
    if (response.binding !== binding || digest(response.png) !== proof.request.sheet) return keep("wrong_evidence");
    const decision = checkDecision(response.decision, proof, draft);
    if (!decision.patch) return keep("no_change");
    const patch = propose(draft, decision, spec);
    if (!patch) return keep("no_gain");
    if (slot.lockedParts?.some(name => patch.targets.has(name))) return keep("protected");
    attempts = 1;
    const image = await render(patch.draft, spec, signal);
    item.image = image;
    item.draft = patch.draft;
    if (await mismatch(copy) || canonicalDigest(files(source).map(([key]) => key)) !==
        canonicalDigest(files(image).map(([key]) => key))) return keep("delivery");
    const verified = await verifyChange(source, image, draft, patch, spec);
    if (signal.aborted) return keep(interrupted());
    if (fingerprint(order) !== originalDigest) return keep("stale");
    if (!verified || !verified.changed || !(verified.gain > 0)) return keep("no_gain");
    return { status: "applied", reason: "verified", attempts, originalDigest, selectedDigest: fingerprint(copy) };
  } catch {
    return keep(signal.aborted ? interrupted() : attempts ? "trial_failed" : "invalid_feedback");
  }
}

// Small synthetic orders for the unprivileged dry run. They do not represent a scored benchmark item.
export function reviewFixture(): ReviewOrder {
  const spec: AssetSpec = { key: "badge", name: "Badge", description: "Two-tone badge", profile: "prop",
    form: "still", size: 32, palette: { policy: "guided", colors: [] }, variant: { key: "base", label: "Base" } };
  const draft: Draft = {
    type: "still-art/1", engine: "pixelbolt", corrections: 0, drafts: 1,
    composition: { subject: "face", feature: "pin", recognition: "Round pin on a metal plate",
      proportions: "1:1", lightFrom: "NW", depth: "Pin over metal", surface: "Polished metal" },
    drawing: { pivot: { x: 16, y: 26 },
      materials: [{ name: "iron", base: "#404359", light: "#404359" }, { name: "gold", base: "#edb433" }],
      parts: [
        { name: "face", material: "iron", role: "body", shapes: [
          { op: "rect", x: 6, y: 6, w: 20, h: 20, tone: "base" },
          { op: "rect", x: 7, y: 7, w: 18, h: 2, tone: "light" },
        ] },
        { name: "pin", material: "gold", role: "detail", shapes: [{ op: "rect", x: 13, y: 13, w: 6, h: 6, tone: "base" }] },
      ] },
  };
  const engine = { id: "pixelbolt", version: "offline/1", reason: "fixture", modelRuns: 0, outputBytes: 65536 };
  return { requiredStates: ["base"], slots: [{ id: "slot", revisionId: "revision", spec, engine, lockedParts: ["pin"] }],
    outputs: [{ slotId: "slot", revisionId: "revision", version: engine.version, state: "base", draft,
      image: pixelArtwork(draft, spec).graphic }] };
}

export function highlight({ binding, png, challenge }: Sheet) {
  return { binding, png, decision: {
    proof: challenge, findings: [{ part: "face", defect: "lost_reflection", frame: 1, endFrame: 1 }],
    patch: { operation: "highlight", finding: 0, index: -1 },
  } };
}

export async function voxelReviewFixture(): Promise<ReviewOrder> {
  const order = reviewFixture(), slot = order.slots[0]!, output = order.outputs[0]!;
  const raw = Buffer.alloc(12 * 1024);
  for (let y = 0; y < 12; y++) for (let z = 9; z < 23; z++) {
    raw.fill(y < 9 ? 1 : 2, y * 1024 + z * 32 + 8, y * 1024 + z * 32 + 24);
  }
  const { files, metadata } = await renderVoxels({ version: "voxel-recipe/3", grid: 32,
    palette: ["#404359", "#edb433"], parts: [], slices: raw.toString("base64") }, 64);
  slot.engine = { id: "voxel", version: "3.0.0", reason: "fixture", modelRuns: 0, outputBytes: 4194304 };
  slot.spec = { ...slot.spec, production: "voxel-static", size: 64 };
  output.version = slot.engine.version;
  delete output.draft;
  output.image = { ...output.image, width: 64, height: 64, png: files.cover, metadata,
    auxiliary: [{ key: "atlas", png: files.atlas, width: 512, height: 64 }],
    modelFiles: [{ format: "glb", bytes: files.glb }, { format: "vox", bytes: files.vox },
      { format: "voxel-recipe", bytes: files["voxel-recipe"] }] };
  return order;
}

export async function replayCreationReview() {
  const order = reviewFixture();
  const feedback = { slotId: "slot", reply: highlight };
  const locked = reviewFixture();
  locked.slots[0]!.lockedParts = ["face"];
  const old = reviewFixture();
  old.outputs[0]!.revisionId = "old";
  const cases: [string, ReviewOrder, Feedback?][] = [
    ["missing-state", { ...order, requiredStates: ["base", "hover", "disabled"] }, feedback],
    ["revision", old, feedback], ["off", order], ["locked", locked, feedback],
    ["interrupted", order, { ...feedback, signal: AbortSignal.abort() }],
    ["once", order, feedback], ["voxel", await voxelReviewFixture(), feedback],
  ];
  return Promise.all(cases.map(async ([caseId, input, options]) => ({ caseId, ...await reviewCreation(input, options) })));
}
