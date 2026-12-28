import { expect, test } from "bun:test";
import { ProjectLaunchBrief } from "@/contracts/release";
import { open, openDigest, reserved } from "./suite";
import { shuffle } from "./probe";

test("Q01 open and reserved cases have unique frozen IDs and valid launch contracts", () => {
  expect(openDigest).toBe("7ba8447d3521981a348b69e7e64ce9d4692d29c455dc8650c85306613beacbdf");
  expect(new Set([...open.map(o=>o.id),...reserved]).size).toBe(40);
  expect(open.filter(o=>o.brief.voxel)).toHaveLength(15);
  for (const entry of open) {
    const { budget, ...launch } = entry.brief;
    expect(ProjectLaunchBrief.parse(launch)).toEqual(launch);
    expect(ProjectLaunchBrief.safeParse(entry.brief).success).toBe(false);
    expect(budget.maxModelRuns).toBe(8);
    expect(reserved).not.toContain(entry.id);
  }
});

test("shuffle protects transparent and translucent pixels, complete RGBA tuples and source", () => {
  const original = Buffer.from("102030ff234567ff11223300567890feabcdefff", "hex");
  const copy = Buffer.from(original);
  const a = shuffle(original,4);
  expect(original).toEqual(copy);
  expect(a).toEqual(shuffle(original,4));
  expect(a.out.subarray(8,16)).toEqual(original.subarray(8,16));
  expect(a.out.toString("hex").match(/.{8}/g)!.sort()).toEqual(original.toString("hex").match(/.{8}/g)!.sort());
  expect(a.total).toBe(3);
  expect(() => shuffle(original.subarray(1),4)).toThrow();
});

test("empty voxel positions and nonzero palette histogram survive shuffle", () => {
  const vox = Buffer.from([1,2,0,3,4,0,5,6,7,8]);
  const {out,changed} = shuffle(vox,1);
  expect(changed).toBeGreaterThan(0);
  expect(out.map(Number).sort()).toEqual(Buffer.from(vox).sort());
  expect(out[2]).toBe(0);
  expect(out[5]).toBe(0);
  expect(shuffle(Buffer.alloc(4),1).changed).toBe(0);
});
