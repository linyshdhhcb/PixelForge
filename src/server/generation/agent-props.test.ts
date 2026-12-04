import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { buildApi } from "../api";
import { createProject, listAssets } from "../catalog/catalog";
import { makeTestStudio } from "../testing";
import { SpritePlan } from "@/contracts/sprite-plan";
import { readPngInfo } from "@/lib/media/png";
import { PIXELBOLT_ENGINE } from "./pixelbolt";

test("confirmed Pixelbolt plans are project-scoped and publish matching PNG bytes", async () => {
  const studio = makeTestStudio();
  const app = buildApi(studio);
  try {
    const project = createProject(studio.db, studio.clock, { name: "Lanterns" });
    const other = createProject(studio.db, studio.clock, { name: "Other project" });
    const spec = SpritePlan.parse({
      title: "Crystal lantern", size: 32, shapes: [
        { op: "rect", x: 13, y: 5, w: 6, h: 7, color: "#d5a84d" },
        { op: "ellipse", x: 7, y: 10, w: 18, h: 16, color: "#16518a" },
        { op: "ellipse", x: 10, y: 12, w: 12, h: 10, color: "#73d5ff" },
      ],
    });
    studio.db.run(
      `INSERT INTO sprite_plans VALUES (:id, :project, :style, :prompt, :model, :spec, :created)`,
      { id: "pln_fixture", project: project.id, style: project.activeStyleRevisionId, prompt: "Crystal lantern",
        model: "test-model", spec: JSON.stringify(spec), created: studio.clock.now().toISOString() },
    );
    const submit = (projectId: string) => app.inject({
      method: "POST", url: `/api/v1/projects/${projectId}/generation/plan-jobs`,
      headers: { "idempotency-key": "lantern" }, payload: { planId: "pln_fixture" },
    });
    expect((await submit(other.id)).statusCode).toBe(404);
    const first = await submit(project.id);
    expect(first.statusCode).toBe(202);
    expect((await submit(project.id)).json()).toMatchObject({ jobId: first.json().jobId, created: false });
    expect(await studio.runner().runOnce()).toBe(true);
    const { job } = (await app.inject(first.json().statusUrl)).json();
    expect(job.state).toBe("succeeded");
    expect(job.result).toMatchObject({ spec, planId: "pln_fixture", engineVersion: PIXELBOLT_ENGINE });
    expect(listAssets(studio.db, project.id)).toHaveLength(1);
    const png = await app.inject(`/api/v1/projects/${project.id}/media/${job.result.fileId}`);
    expect(readPngInfo(png.rawPayload)).toMatchObject({ width: 32, height: 32, colorType: 6 });
    expect(createHash("sha256").update(png.rawPayload).digest("hex")).toBe(job.result.sha256);
  } finally {
    await app.close();
    studio.cleanup();
  }
});
