import { comparison } from "./evidence";
import type { ReviewSummary } from "@/contracts/asset-plan";
import path from "node:path";
import { canonicalDigest } from "@/domain/canonical-json";
import type { AssetSpec, EngineChoice } from "@/contracts/asset-plan";
import { DomainFailure } from "../../../errors";
import { measure, observe } from "../../../observability";
import { drawingProgressReporter } from "../../agent-replies";
import type { AssetEngine, PrepareContext, RenderContext } from "../registry";
import type { Graphic } from "../pixelbolt/pixelbolt";
import { checkDecision, digest, draftSchema, evidence, type Decision, type Draft, type Evidence } from "./evidence";
import { propose, verifyChange } from "./patch";
import { ask, type Ask } from "./codex";
import type { AsepriteReviewSettings } from "../../../runtime-settings";

type Outcome = "applied" | "kept" | "unavailable" | "interrupted";
type Reason =
  | "no_reviewer"
  | "no_change"
  | "quota"
  | "timeout"
  | "unconfirmed"
  | "invalid_patch"
  | "no_gain"
  | "protected"
  | "replaced"
  | "interrupted"
  | "trial_failed";
type Review = {
  version: "visual/1";
  status: Outcome;
  reason: Reason;
  elapsedMs: number;
  request: Evidence["request"];
  decision?: Omit<Decision, "proof">;
  before?: Draft;
  comparison?: string;
  selected: string;
  adopted: string;
  candidate?: string;
  verification?: NonNullable<Awaited<ReturnType<typeof verifyChange>>>;
};
type Receipt = Draft & { visualAudit: Review };
type Trial = {
  render: (candidate: Draft) => Promise<Graphic>;
  validate: (candidate: Graphic) => void;
  checkpoint: (receipt: Receipt) => void;
};
export async function reviewOnce(
  input: Draft,
  first: Graphic,
  spec: AssetSpec,
  version: string,
  options: AsepriteReviewSettings | undefined,
  context: Pick<PrepareContext, "dataDir" | "signal">,
  trial: Trial,
  infer: Ask = ask,
) {
  const { signal, dataDir } = context;
  signal.throwIfAborted();
  trial.validate(first);
  const progress = drawingProgressReporter();
  const start = Date.now(),
    proof = await evidence(first, input, spec, version);
  const { request } = proof;
  let decision: Review["decision"], candidate: string | undefined, verification: Review["verification"];
  const finish = (status: Outcome, reason: Reason, draft = input, image = first) => {
    const elapsedMs = Date.now() - start;
    const visualAudit: Review = {
      version: "visual/1",
      request,
      status,
      reason,
      elapsedMs,
      selected: canonicalDigest(draft),
      adopted: digest(image.png),
      ...(decision && { decision }),
      ...(candidate && { candidate }),
      ...(verification && { verification }),
      ...(status === "applied" && { before: input }),
    };
    const receipt: Receipt = { ...draft, visualAudit };
    if (status !== "interrupted") {
      const issue = decision?.findings[decision.patch?.finding ?? 0];
      progress?.({
        kind:
          status === "applied" ? "slot.refined" : status === "kept" ? "slot.review_kept" : "slot.review_unavailable",
        reviewReason: reason,
        elapsedMs,
        ...(issue && { part: issue.part, frame: issue.frame, endFrame: issue.endFrame, defect: issue.defect }),
      });
      observe("visual.decision", {
        reason,
        outcome: status === "applied" ? "ok" : "skipped",
        elapsedMs,
        findings: decision?.findings.length ?? 0,
      });
    }
    return { receipt, image };
  };
  signal.throwIfAborted();
  // This durable, non-billable fallback is written BEFORE handing bytes to the reviewer.
  trial.checkpoint(finish("interrupted", "interrupted").receipt);
  if (!options) return finish("unavailable", "no_reviewer");
  progress?.({ kind: "slot.reviewing" });
  let attempted = false;
  try {
    const raw = await measure("visual.review", () => infer(proof, input, spec, options, dataDir, signal), "agent");
    signal.throwIfAborted();
    const { proof: _, ...confirmed } = checkDecision(raw, proof, input);
    decision = confirmed;
    if (!decision.patch) return finish("kept", "no_change");
    if (
      request.source !== digest(first.png) ||
      request.recipe !== canonicalDigest(input) ||
      request.constraints !== canonicalDigest(spec)
    )
      return finish("kept", "invalid_patch");
    const patch = propose(input, { ...decision, proof: proof.challenge }, spec);
    if (!patch) return finish("kept", "no_gain");
    progress?.({ kind: "slot.refining" });
    attempted = true;
    const output = await measure("visual.trial", () => trial.render(patch.draft), "worker");
    signal.throwIfAborted();
    trial.validate(output);
    candidate = digest(output.png);
    verification = await verifyChange(first, output, input, patch, spec);
    signal.throwIfAborted();
    if (!verification) return finish("kept", "protected");
    const preview = await comparison(first, output, spec.size);
    signal.throwIfAborted();
    const applied = finish("applied", "replaced", patch.draft, output);
    applied.receipt.visualAudit.comparison = preview;
    return applied;
  } catch (err) {
    signal.throwIfAborted();
    if (attempted) return finish("kept", "trial_failed");
    if (err instanceof DomainFailure) {
      if (err.code === "budget_exceeded") return finish("unavailable", "quota");
      if (err.code === "capability_missing") return finish("unavailable", "no_reviewer");
      if (err.code === "provider_unavailable")
        return finish("unavailable", err.details?.reason === "deadline" ? "timeout" : "unconfirmed");
    }
    return finish("unavailable", "invalid_patch");
  }
}

export function reviewingEngine(engine: AssetEngine, choice: EngineChoice): AssetEngine {
  let memo: { key: string; image: Graphic } | undefined;
  return {
    ...engine,
    version: choice.version,
    estimate: () => ({ modelRuns: choice.modelRuns, outputBytes: choice.outputBytes }),
    async prepare(spec, context) {
      const check = context.execution?.visualCheck;
      if (
        !check ||
        canonicalDigest(check) !== choice.configurationHash ||
        !check.engines.includes(engine.id) ||
        !!check.reviewer !== (choice.visualCheck?.mode === "codex")
      )
        throw new DomainFailure("revision_conflict", "The visual reviewer does not match this plan.");
      if (!context.saveFallbackRecipe)
        throw new DomainFailure("capability_missing", "This review requires a durable checkpoint.");
      const draft = draftSchema.parse(await engine.prepare(spec, context));
      const ctx: RenderContext = {
        workDir: path.join(context.dataDir, "staging"),
        dependencies: context.dependencies,
        signal: context.signal,
        readDependency: async () => {
          throw new DomainFailure("validation_failed", "Standalone review cannot read another slot.");
        },
      };
      const render = async (d: Draft) => engine.generate(d, spec, ctx);
      const first = await render(draft);
      const { receipt, image } = await reviewOnce(draft, first, spec, choice.version, check.reviewer, context, {
        render,
        validate: (g) => engine.inspect(g),
        checkpoint: context.saveFallbackRecipe,
      });
      memo = { key: canonicalDigest(receipt), image };
      return receipt;
    },
    async generate(value, spec, ctx) {
      const { visualAudit: a, ...rest } = value as Receipt;
      const draft = draftSchema.parse(rest);
      if (
        !a ||
        a.version !== "visual/1" ||
        a.request.engine !== choice.version ||
        a.request.constraints !== canonicalDigest(spec) ||
        a.selected !== canonicalDigest(draft) ||
        canonicalDigest(a.before ?? draft) !== a.request.recipe
      )
        throw new DomainFailure("revision_conflict", "The reviewed drawing changed.");
      const graphic = memo?.key === canonicalDigest(value) ? memo.image : await engine.generate(draft, spec, ctx);
      memo = undefined;
      if (digest(graphic.png) !== a.adopted)
        throw new DomainFailure("revision_conflict", "The approved render changed.");
      if (a.status === "interrupted")
        drawingProgressReporter()?.({
          kind: "slot.review_unavailable",
          reviewReason: a.reason,
          elapsedMs: a.elapsedMs,
        });
      return {
        ...graphic,
        metadata: {
          ...graphic.metadata,
          visualReview: {
            version: a.version,
            status: a.status,
            reason: a.reason,
            elapsedMs: a.elapsedMs,
            source: a.request.source,
            adopted: a.adopted,
            edits: Number(a.status === "applied"),
            findings: a.decision?.findings ?? [],
          },
        },
      };
    },
  };
}
export function reviewSummary(value: unknown): ReviewSummary | undefined {
  const audit = (value as Receipt | null)?.visualAudit;
  if (!audit || audit.version !== "visual/1") return;
  const issue = audit.decision?.findings[audit.decision.patch?.finding ?? 0];
  return {
    status: audit.status,
    reason: audit.reason,
    elapsedMs: audit.elapsedMs,
    ...(issue && { defect: issue.defect, frame: issue.frame, endFrame: issue.endFrame, part: issue.part }),
  };
}
