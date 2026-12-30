import { expect, test } from "bun:test";
import { buildApi } from "../../api";
import { makeTestStudio } from "../../testing";

test("launch rejects review-first lists without writes and accepts explicit automatic processing", async () => {
  const studio = makeTestStudio();
  const app = buildApi(studio);
  const key = crypto.randomUUID();
  const headers = process.env.PIXELFORGE_LOCAL_ACCESS_TOKEN ? { authorization: "Bearer " + process.env.PIXELFORGE_LOCAL_ACCESS_TOKEN } : {};
  const launch = (prompt: string, planFirst: boolean, autoGenerate: boolean, proxy = false) => app.inject({
    method: "POST", url: "/api/v1/projects/launch",
    headers: { ...headers, "idempotency-key": key, ...(proxy && { "x-pixelforge-public-proxy": "1" }) },
    payload: { name: "Harbor", brief: { prompt, locale: "zh-CN" }, planFirst, autoGenerate, pixelEnginePreference: "pixelbolt" },
  });
  const list = "铜钥匙｜青铜色\n背包｜红色";
  const numbered = "生成 2 个道具\n1. 铜钥匙：青铜色\n2. 背包：红色";
  try {
    for (const prompt of [list, numbered]) {
      for (const automatic of [false, true]) {
        const denied = await launch(prompt, true, automatic);
        expect(denied.statusCode).toBe(400);
        expect(denied.json()).toMatchObject({ code: "validation_failed", details: { reason: "inventory_plan_first" } });
        expect(denied.body).not.toContain("铜钥匙");
      }
    }
    const mismatch = await launch("生成 3 个道具\n" + list, true, false);
    expect(mismatch.statusCode).toBe(422);
    expect(mismatch.json()).toMatchObject({ code: "coverage_incomplete", details: { expected: 3, listed: 2 } });
    const proxy = await launch(list, false, true, true);
    expect(proxy.json().code).toBe("capability_missing");
    expect(studio.db.get("SELECT COUNT(*) AS n FROM projects")).toEqual({ n: 0 });
    expect(studio.db.get("SELECT COUNT(*) AS n FROM project_release_submissions")).toEqual({ n: 0 });
    expect(studio.db.get("SELECT COUNT(*) AS n FROM release_inventories")).toEqual({ n: 0 });
    expect(studio.db.get("SELECT COUNT(*) AS n FROM jobs")).toEqual({ n: 0 });
    const accepted = await launch(list, false, true);
    expect(accepted.statusCode).toBe(201);
    expect(accepted.json().autoProduction).toBe(true);
    expect((await launch(list, false, true)).json()).toEqual(accepted.json());
    expect(studio.db.get("SELECT COUNT(*) AS n FROM projects")).toEqual({ n: 1 });
    expect(studio.db.get("SELECT COUNT(*) AS n FROM release_items")).toEqual({ n: 2 });
  } finally { await app.close(); studio.cleanup(); }
});
