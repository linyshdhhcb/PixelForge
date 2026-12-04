import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { readPngInfo } from "@/lib/media/png";
import { readZip } from "@/lib/zip";
import { buildApi } from "../api";
import { createProject, getRevision, listAssets } from "../catalog/catalog";
import { StaleAttemptError } from "../jobs/queue";
import { makeTestStudio } from "../testing";

type Delivery = { assetId: string; revisionId: string; fileId: string; sha256: string; inputDigest: string };

function hash(bytes: Uint8Array) {
  return createHash("sha256").update(bytes).digest("hex");
}

test("confirmed briefs produce deterministic PNGs and a Godot archive from the same revision", async () => {
  const studio = makeTestStudio();
  const api = buildApi(studio);
  try {
    const project = createProject(studio.db, studio.clock, { name: "Static props" });
    const base = `/api/v1/projects/${project.id}`;
    const prepare = async (prompt: string, locale: "zh-CN" | "en") => {
      const response = await api.inject({ method: "POST", url: `${base}/generation/specs`, payload: { prompt, locale } });
      expect(response.statusCode).toBe(200);
      return { prompt, locale, ...response.json() };
    };
    const submit = async (payload: unknown, key: string) => api.inject({
      method: "POST", url: `${base}/generation/jobs`, headers: { "idempotency-key": key }, payload: payload as object,
    });
    const delivery = async (url: string): Promise<Delivery> => {
      expect(await studio.runner().runOnce()).toBe(true);
      const response = await api.inject(url);
      expect(response.json().job.state).toBe("succeeded");
      return response.json().job.result;
    };

    const map = await prepare("做一张 512×512 村庄地图", "zh-CN");
    expect(map.spec).toEqual({ template: null, color: null, size: null, transparent: true });
    expect(map.issues).toEqual(expect.arrayContaining([{ field: "template", code: "unsupported" }, { field: "size", code: "unsupported" }]));
    const { prompt, locale, spec, styleRevisionId } = await prepare("生成一个 32×32 的红色药水瓶，透明背景", "zh-CN");
    expect(spec).toEqual({ template: "potion", color: "red", size: 32, transparent: true });
    const potionBody = { prompt, locale, spec, styleRevisionId, seed: 37 };
    expect((await submit({ ...potionBody, spec: { ...spec, size: 512 } }, "bad")).statusCode).toBe(422);
    const other = createProject(studio.db, studio.clock, { name: "Another project" });
    expect((await submit({ ...potionBody, styleRevisionId: other.activeStyleRevisionId }, "foreign")).statusCode).toBe(404);

    const queued = await submit(potionBody, "potion");
    expect(queued.statusCode).toBe(202);
    const same = await submit(potionBody, "potion");
    expect(same.json()).toMatchObject({ jobId: queued.json().jobId, created: false });
    expect((await submit({ ...potionBody, seed: 38 }, "potion")).statusCode).toBe(409);
    const potion = await delivery(queued.json().statusUrl);
    const media = await api.inject(`${base}/media/${potion.fileId}`);
    expect(media.statusCode).toBe(200);
    expect(readPngInfo(media.rawPayload)).toMatchObject({ width: 32, height: 32, colorType: 6 });
    expect(hash(media.rawPayload)).toBe(potion.sha256);
    expect(getRevision(studio.db, project.id, potion.revisionId)).toMatchObject({
      status: "approved", styleRevisionId, technicalReport: { spec, seed: 37, inputDigest: potion.inputDigest },
    });

    const { spec: keySpec } = await prepare("Make a blue 32×32 key", "en");
    expect(keySpec).toMatchObject({ template: "key", color: "blue" });
    const keyBody = { ...potionBody, prompt: "Make a blue 32×32 key", locale: "en", spec: keySpec };
    const key = await delivery((await submit(keyBody, "key-1")).json().statusUrl);
    const repeated = await delivery((await submit(keyBody, "key-2")).json().statusUrl);
    expect(key.sha256).not.toBe(potion.sha256);
    expect(repeated.sha256).toBe(key.sha256);
    expect(repeated.inputDigest).toBe(key.inputDigest);

    const exported = await api.inject({
      method: "POST", url: `${base}/exports`, payload: { profile: "godot-v1", revisionIds: [potion.revisionId] },
    });
    expect(exported.statusCode).toBe(202);
    expect(await studio.runner().runOnce()).toBe(true);
    const archive = await api.inject(`${exported.headers.location}/download`);
    expect(archive.statusCode).toBe(200);
    const zip = readZip(archive.rawPayload);
    const manifest = JSON.parse(Buffer.from(zip.read("manifest.json")).toString("utf8"));
    expect(manifest.entries[0].revisionId).toBe(potion.revisionId);
    expect(hash(zip.read(manifest.files[0].path))).toBe(potion.sha256);
    expect(zip.paths).toContain("godot/project.godot");
  } finally {
    await api.close();
    studio.cleanup();
  }
});

test("an expired or cancelled attempt cannot publish a generation result", async () => {
  const studio = makeTestStudio();
  const api = buildApi(studio);
  try {
    const project = createProject(studio.db, studio.clock, { name: "Recovery" });
    const enqueue = (key: string) => api.inject({
      method: "POST", url: `/api/v1/projects/${project.id}/generation/jobs`, headers: { "idempotency-key": key },
      payload: { prompt: "coin", locale: "en", spec: { template: "coin", color: "gold", size: 16, transparent: true },
        styleRevisionId: project.activeStyleRevisionId },
    });
    const queued = await enqueue("recover");
    const original = studio.queue.claim("stopped-worker")!;
    expect(original.job.id).toBe(queued.json().jobId);
    studio.clock.advance(studio.queue.options.leaseMs);
    expect(studio.queue.heartbeat(original.attempt)).toBe(false);
    expect(() => studio.queue.succeed(original.attempt, () => { throw new Error("stale attempt published"); })).toThrow(StaleAttemptError);
    expect(await studio.runner().runOnce()).toBe(true);
    expect((await api.inject(queued.json().statusUrl)).json().job).toMatchObject({ state: "succeeded", attemptCount: 2 });

    const cancelled = await enqueue("cancel");
    await api.inject({ method: "POST", url: `${cancelled.json().statusUrl}/cancel` });
    expect((await api.inject(cancelled.json().statusUrl)).json().job).toMatchObject({ state: "cancelled", result: null });
    expect(await studio.runner().runOnce()).toBe(false);
    expect(listAssets(studio.db, project.id)).toHaveLength(1);
  } finally {
    await api.close();
    studio.cleanup();
  }
});
