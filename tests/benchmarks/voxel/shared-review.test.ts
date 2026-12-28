import { expect, test } from "bun:test";
import { names, suitePath } from "./shared-cases";
import { aggregate, type Entry, type Reviews } from "./shared-review";

function fixture() {
  const reviews:Reviews = { one:{}, two:{}, decisions:{} };
  const entries = new Map<string,Entry>();
  for (const id of names) {
    const phase = {sessions:1,reportedSessions:1,ms:100,inputTokens:12,outputTokens:10,cacheReadTokens:0,cacheWriteTokens:0};
    entries.set(id,{id,verified:true,ms:300,renderMs:10,modelUsage:{plan:phase,recipe:phase}});
    reviews.one[id] = {ok:true,notes:"Clear silhouette and all cues"};
    reviews.two[id] = {ok:true,notes:"Correct colors, front, rear and profile"};
  }
  return { reviews, entries };
}

test("last attempt replaces the initial vote, preserves cost and never hides missing reviews", () => {
  const { reviews,entries } = fixture();
  entries.set("weapon3-r",{...entries.get("weapon3")!,id:"weapon3-r",verified:false});
  const failed = aggregate(entries,reviews);
  expect(failed.total).toMatchObject({initialPassed:20,finalPassed:19,finalVerified:19,repairs:1});
  expect(failed.usage.sessions).toBe(42);
  entries.get("weapon3-r")!.verified=true;
  expect(aggregate(entries,reviews).meetsReviewThreshold).toBe(false);
  reviews.one["weapon3-r"] = {ok:true,notes:"Visible"};
  reviews.two["weapon3-r"] = {ok:false,notes:"Obscured"};
  expect(aggregate(entries,reviews).meetsReviewThreshold).toBe(false);
  reviews.decisions["weapon3-r"] = {ok:true,notes:"Visible at 45 degrees"};
  expect(aggregate(entries,reviews).meetsReviewThreshold).toBe(true);
});

test("category minimum cannot be offset by extra passes elsewhere", () => {
  const {reviews,entries}=fixture();
  for (const id of ["prop1","prop4"]) entries.get(id)!.verified=false;
  expect(aggregate(entries,reviews)).toMatchObject({total:{finalPassed:18},meetsReviewThreshold:false});
  reviews.one["plant1-r"]={ok:true,notes:"Missing repair"};
  expect(()=>aggregate(entries,reviews)).toThrow("missing attempt");
  expect(()=>suitePath("../invalid")).toThrow();
});
