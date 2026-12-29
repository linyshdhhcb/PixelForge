import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { freezeRehearsal, rehearse } from "./creation-gate";
import { replayCreationReview } from "./creation-review";
import {
  blindCreation, creationFingerprint, lockCreationReviews, revealCreation, sealCreation, type CreationReview,
} from "./creation-seal";
import { creationVerdict } from "./creation-verdict";
import { reserved } from "./suite";

// Exercise the locked ballot with identical failing marks. No opinion about actual art is implied.
function mockMark(revision: string | null): CreationReview["left"] {
  return revision === null ? null : {
    revision, scores: [1, 1, 1, 1, 1], required: false, noRework: false,
    notes: ["fixture-required", "fixture-silhouette", "fixture-color", "fixture-continuity", "fixture-usability"],
  };
}

export async function dryRun() {
  const root = mkdtempSync(join(tmpdir(), "pf-q02-dry-"));
  try {
    const seal = sealCreation(root, "dry", reserved.map(id => ({ id, required: "synthetic-" + id })), {
      revealed: reserved.map(id => creationFingerprint("previous-" + id)), showcase: [], tuning: [],
    });
    const plan = freezeRehearsal(root, seal, "feedback");
    const { stop, orders, events } = rehearse(root, plan, { mode: "synthetic-only", digest: plan.digest });
    if (stop || orders.length !== 80) throw Error("Q02: incomplete simulation");
    const pairs = orders.filter(row => row.side === "A").map(({ id, delivered }) => ({
      id, control: delivered, candidate: orders.find(row => row.id === id && row.side === "B")!.delivered,
    }));
    const blind = blindCreation(root, seal, pairs);
    const votes = blind.rows.map(({ token, left, right }): CreationReview => ({
      token, left: mockMark(left), right: mockMark(right), preference: "both-bad",
    }));
    const receipt = lockCreationReviews(root, seal, blind.digest, votes);
    const reviews = revealCreation(root, seal, blind.digest, receipt);
    const verdict = creationVerdict({ limits: plan.limits, schedule: plan.schedule, orders, reviews, selections: [] });
    const replay = await replayCreationReview();
    return {
      mode: "synthetic-only", realRequests: 0, realQuality: "untested", production: "unchanged",
      simulation: {
        digest: plan.digest, pairs: verdict.pairs, tasks: orders.length, events: events.length,
        status: verdict.status, reasons: verdict.reasons, recommendedEngines: verdict.recommendedEngines,
      },
      review: replay.map(({ caseId, status, reason, attempts }) => ({ caseId, status, reason, attempts })),
    };
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

if (import.meta.main) {
  if (Bun.argv.length !== 3 || Bun.argv[2] !== "--dry-run") {
    console.error("Q02: only --dry-run is supported");
    process.exitCode = 2;
  } else {
    try { console.log(JSON.stringify(await dryRun(), null, 2)); }
    catch {
      console.error("Q02: offline rehearsal failed");
      process.exitCode = 1;
    }
  }
}
