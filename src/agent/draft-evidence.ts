import { AsyncLocalStorage } from "node:async_hooks";
import { canonicalDigest } from "@/domain/canonical-json";
import { drawingReasons, type SubmissionIssue } from "@/contracts/submission-diagnostics";

const supported = new Set(["submit_state_geometry", "submit_sections", "submit_pixel_art", "submit_layered_still"]);
const reasons = new Set<string>([...drawingReasons, "voxel_detached", "invalid_sections"]);
type Choice = "first" | "explicit" | "tie" | "higher" | "lower";
export type DraftEvent =
  | { kind:"invalid"; reason:string }
  | { kind:"pending" }
  | { kind:"image"; source:"initial"|"feedback" }
  | { kind:"valid"; digest:string|null; score:number; source:"seed"|"model"; choice:Choice };
export type DraftTrace = {
  tool:string;
  model:string;
  transport:"builtin"|"acp";
  events:DraftEvent[];
  incomplete:boolean;
};
const scope = new AsyncLocalStorage<DraftTrace[]>();

// No global switch, network API or persistence. The benchmark owns one collection per order.
export function withDraftEvidence<T>(traces: DraftTrace[], task:()=>T): T {
  return scope.run(traces, task);
}

export function draftRecorder(tool:string, model:string, acp:boolean) {
  const records = scope.getStore();
  if (!records || !supported.has(tool) || records.length >= 128) return;
  const trace: DraftTrace = { tool, model, transport:acp?"acp":"builtin", events:[], incomplete:false };
  records.push(trace);
  function add(event:DraftEvent) {
    if (trace.events.length < 64) trace.events.push(event);
    else trace.incomplete = true;
  }
  return {
    add,
    reject(issue?:SubmissionIssue) {
      const reason = issue?.reason;
      add({kind:"invalid", reason:reason && reasons.has(reason) ? reason :
        issue?.code === "custom" ? "drawing" : "schema"});
    },
    valid(value:unknown, score:number, previous:number|undefined, preferred:boolean, seeded:boolean) {
      let digest: string|null = null;
      try { digest = canonicalDigest(value); } catch { trace.incomplete = true; }
      const choice = previous === undefined ? "first" : preferred ? "explicit" :
        score === previous ? "tie" : score > previous ? "higher" : "lower";
      add({ kind:"valid", score, digest, choice, source:seeded?"seed":"model" });
    },
  };
}

// Evidence is supplied by separate checks. An absent assessment never justifies replacement.
export type PairAssessment = {
  first:"acceptable"|"bad"|"unknown";
  second:"improved"|"bad"|"conflict"|"unknown";
  protectedArea:"intact"|"changed"|"unknown";
  timedOut?:boolean;
  needsImage?:boolean;
};
export function replayPair(trace:DraftTrace, assessment:PairAssessment) {
  const drafts = trace.events.filter(e=>e.kind==="valid");
  const second = drafts[1];
  const previous = second && second.choice!=="lower" ? 2 : drafts.length ? 1 : null;
  function result(proposed:1|2|null, reason:string) {
    return {previous,proposed,reason,changed:previous!==proposed};
  }
  if (trace.incomplete || drafts.length>2) return result(null,"incomplete");
  if (!drafts.length) return result(null,"no_valid_draft");
  const fallback = assessment.first==="bad" ? null : 1;
  if (assessment.timedOut) return result(fallback,"timeout");
  if (!second) return result(fallback,"single");
  if (assessment.protectedArea!=="intact") return result(fallback,"protection_"+assessment.protectedArea);
  if (assessment.second==="bad") return result(fallback,fallback?"worse":"both_bad");
  if (assessment.needsImage && !trace.events.some(e=>e.kind==="image"))
    return result(fallback,trace.transport==="acp"?"image_unknown":"text_only");
  if (assessment.second==="improved") return result(2,"target_improved");
  return result(fallback,assessment.second==="conflict"?"conflict":"no_evidence");
}
