import { z } from "zod";
import { ensure } from "./base";
const score = z.number().int().min(0).max(2);
export const ballot = z.strictObject({
  alias: z.string().regex(/^[A-F0-9]{8}$/),
  recognition: z.string().trim().min(1).max(240),
  scores: z.tuple([score, score, score, score, score]),
  disqualified: z.boolean(),
  reason: z.string().trim().min(1).max(420),
});
export const review = z.strictObject({
  reviewer: z.string().regex(/^[a-z0-9_-]{2,32}$/i),
  kind: z.enum(["human", "vision"]),
  orderHash: z.string().length(64),
  ballots: z.array(ballot),
});
export type Ballot = z.infer<typeof ballot>;
export type Review = z.infer<typeof review>;
const total = (vote: Ballot) => vote.scores.reduce((a, b) => a + b, 0);
function grade(votes: Ballot[]) {
  const scores = votes.map(total).sort((a, b) => a - b);
  return scores.length === 3 ? scores[1]! : (scores[0]! + scores[1]!) / 2;
}
export function absolute(technical: boolean, votes: Ballot[]) {
  const average = technical && votes.length === 2 ? grade(votes) : null;
  const valid = votes.every((v) => !v.disqualified && !v.scores.includes(0));
  return { average, usable: average === null ? null : average >= 8 && valid };
}
export function paired(oldOK: boolean, newOK: boolean, left: Ballot[], right: Ballot[]) {
  if (!newOK) return "technical_failure";
  if (!oldOK) return absolute(newOK, right.slice(0, 2)).usable ? "technical_recovery" : "not_comparable";
  ensure(left.length === right.length, "unmatched_reviewers");
  if (left.length < 2) return "pending";
  const delta = left.slice(0, 2).map((v, i) => total(right[i]!) - total(v));
  const split = delta[0]! * delta[1]! < 0;
  if (split && left.length < 3) return "needs_third";
  const n = split ? 3 : 2;
  const diff = grade(right.slice(0, n)) - grade(left.slice(0, n));
  return diff >= 1 ? "win" : diff <= -1 ? "loss" : "tie";
}
