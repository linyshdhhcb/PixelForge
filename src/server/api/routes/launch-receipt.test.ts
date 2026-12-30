import { test, expect } from "bun:test";
import { buildApi } from "../../api";
import { makeTestStudio } from "../../testing";

test("a receipt only looks up an existing local submission and never queues work", async () => {
  const studio = makeTestStudio();
  const app = buildApi(studio);
  const headers = process.env.PIXELFORGE_LOCAL_ACCESS_TOKEN ? { authorization: "Bearer " + process.env.PIXELFORGE_LOCAL_ACCESS_TOKEN } : {};
  const lookup = (id: string, proxy = false) => app.inject({
    method: "GET", url: "/api/v1/projects/launch-receipt",
    headers: { ...headers, "idempotency-key": id, ...(proxy && { "x-pixelforge-public-proxy": "1" }) },
  });
  try {
    expect((await lookup("invalid")).statusCode).toBe(400);
    expect((await lookup(crypto.randomUUID())).statusCode).toBe(404);
    for (const mode of ["automatic", "inventory", "manual"]) {
      const id = crypto.randomUUID();
      const prompt = mode === "inventory" ? "铜钥匙｜青铜色\n背包｜红色" : "一个蓝色背包";
      const launch = () => app.inject({ method: "POST", url: "/api/v1/projects/launch",
        headers: { ...headers, "idempotency-key": id }, payload: { name: "Backpack",
          brief: { prompt, locale: "zh-CN" }, autoGenerate: mode !== "manual", planFirst: mode === "manual" } });
      const response = await launch();
      expect(response.statusCode).toBe(201);
      const { project, creationId } = response.json();
      const receipt = await lookup(id);
      expect(receipt.json()).toEqual({ projectId: project.id, ...(mode === "automatic" && { creationId }),
        ...(mode === "inventory" && { autoProduction: true }) });
      expect(receipt.headers["cache-control"]).toBe("no-store");
      const denied = await lookup(id, true);
      expect(denied.statusCode).toBe(422);
      expect(denied.json().code).toBe("capability_missing");
      expect((await launch()).json()).toEqual(response.json());
    }
    expect(studio.db.get("SELECT COUNT(*) AS n FROM projects")).toEqual({ n: 3 });
    expect(studio.db.get("SELECT COUNT(*) AS n FROM jobs")).toEqual({ n: 1 });
  } finally { await app.close(); studio.cleanup(); }
});
