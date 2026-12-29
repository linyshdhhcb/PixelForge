import { expect, test } from "bun:test";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { creationReport } from "./creation-baseline";

const repo = path.resolve(import.meta.dir, "../../..");

test("Q01 reports verified samples separately from the historical orders", async () => {
  const report = await creationReport(path.join(repo, "starter"));
  expect(report.pairs).toBe(40);
  expect(report.starter).toEqual({
    version: "starter/2",
    manifestVerified: true,
    mediaVerified: true,
    counts: { projects: 8, cards: 911, assets: 979, files: 1969 },
  });
  expect(report.versions[1].firstRoundA).toEqual(["T01", "T02"]);
  expect(report.versions[2].completeUpperBound).toBe(30);
});

test("Q01 rejects a changed manifest or same-size damaged media without publishing a partial report", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "pf-q01-deny-"));
  try {
    const starter = path.join(dir, "starter");
    mkdirSync(starter);
    const manifest = path.join(starter, "manifest.json");
    const source = path.join(repo, "starter");
    writeFileSync(manifest, "{}");
    const damaged = readFileSync(path.join(source, "media.zip"));
    damaged[0] = damaged[0]! ^ 1;
    writeFileSync(path.join(starter, "media.zip"), damaged);
    await expect(creationReport(starter)).rejects.toThrow("manifest.json 读取或校验失败");
    copyFileSync(path.join(source, "manifest.json"), manifest);
    await expect(creationReport(starter)).rejects.toThrow("media.zip 读取或校验失败");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
