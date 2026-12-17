import type { Page, Route } from "@playwright/test";
import { encode } from "fast-png";
import type { AssetSpec, PlanIR, SlotOutput } from "../../src/contracts/asset-plan";
import type { Job, RunSummary, Slot } from "../features/project-workspace/production/run-types";
import type { ProjectSummary } from "../features/projects/project-session";
import type { WorkspaceSummary } from "../features/project-workspace/types";

export const brief = "制作一个 16 像素铜边宝箱，包含关闭和打开状态";
export const recentProject = {
  id: "prj_recentchest", name: "铜矿物语", lastActivityAt: "2026-01-01T12:00:00Z",
  assetCount: 0, coverFileId: null,
} satisfies ProjectSummary;
export const createdProjectId = "prj_browserchest";
export const variants = [
  { key: "closed", label: "关闭状态", requirement: "required" },
  { key: "open", label: "打开状态", requirement: "optional" },
] as const;

const planId = "plan_browserchest";
const jobId = "job_browserchest";
const digest = "a".repeat(64);
const spec = {
  key: "chest", name: "铜边宝箱", profile: "prop", production: "chest", form: "still",
  description: "16 像素铜边宝箱", size: 16,
  palette: { policy: "guided", colors: ["#9d6944", "#efba6d"] },
} satisfies Omit<AssetSpec, "variant">;

export const plan: PlanIR = {
  version: 1, compilerVersion: "test", styleRevisionId: "sty_browser", styleDigest: digest,
  digest, budget: { maxModelRuns: 8, maxVariants: 16, maxOutputBytes: 1024 * 1024 },
  intent: {
    summary: brief, questions: [],
    assets: [{ key: spec.key, name: spec.name, profile: spec.profile, production: spec.production,
      description: spec.description, size: spec.size, variants: [...variants], directions: [], actions: [], dependsOn: [] }],
  },
  slots: variants.map(({ key, label, requirement }) => ({
    id: `chest:${key}`, spec: { ...spec, variant: { key, label } }, requirement,
    dependencies: [], blockedBy: [], digest,
    engine: { id: "pixelbolt", version: "test", reason: "Fixture", modelRuns: 0, outputBytes: 1024 },
  })),
};

export const expectedSubmission = { planId, digest, slotIds: plan.slots.map(slot => slot.id) };

const previewPng = Buffer.from(encode({
  width: spec.size, height: spec.size, channels: 3, data: new Uint8Array(spec.size ** 2 * 3).fill(128),
}));
const downloadSvg = '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16"><rect width="16" height="16" fill="#9d6944"/></svg>';
const outputs: Slot[] = plan.slots.map(slot => ({
  id: slot.id, name: spec.name, assetKey: spec.key, profile: spec.profile, label: slot.spec.variant.label, error: null,
  artifact: {
    assetId: "ast_" + slot.spec.variant.key, revisionId: `rev_${slot.spec.variant.key}`, fileId: `file_${slot.spec.variant.key}`,
    sha256: digest, bytes: previewPng.length, width: spec.size, height: spec.size,
    title: `${spec.name} · ${slot.spec.variant.label}`,
  } satisfies SlotOutput,
}));

export function fixtureSummary(project: ProjectSummary, override: Partial<WorkspaceSummary> = {}): WorkspaceSummary {
  return { project: { ...project, activeStyleRevisionId: "sty_browser", createdAt: project.lastActivityAt, updatedAt: project.lastActivityAt },
    latest: null, plan: null, batch: null, batches: [], jobs: [], variants: [], groups: [],
    totals: { planned: 0, generated: 0, passed: 0, pending: 0, failed: 0 }, events: [], runs: [], coverFileId: project.coverFileId,
    running: false, next: "scope", ...override };
}

export async function mockStudioApi(page: Page, automatic?: { ready: boolean }) {
  const projects = [{ ...recentProject }, { ...recentProject, id: "prj_island", name: "海岛航线" }];
  const createdUrl = `/api/v1/projects/${createdProjectId}`;
  const statusUrl = `${createdUrl}/generation/asset-runs/${jobId}`;
  let runs: RunSummary[] = [];
  let planned = false;
  let prompt: string | null = null;
  let polls = 0;
  let selectedIds: string[] = [];
  const batchId = "bat_browserchest";
  function draft() {
    return { id: batchId, digest, state: runs.length ? "running" : "draft", snapshot: {
      logical: plan.slots.filter(slot => selectedIds.includes(slot.id)).map(slot => ({ id: slot.id, slot, automatic: false })),
      chunks: [{}], reservedModelRuns: 0, reservedBytes: 2048,
    } };
  }

  await page.route("**/api/v1/**", async (route: Route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    const method = request.method();
    if (path === "/api/v1/generation/pixel-engines" && method === "GET") {
      return route.fulfill({ json: { aseprite: { available: false } } });
    }
    if (path === "/api/v1/projects" || path === "/api/v1/projects/launch") {
      if (method === "GET") return route.fulfill({ json: { projects } });
      if (method === "POST") {
        const project = { ...recentProject, id: createdProjectId, name: request.postDataJSON().name };
        projects.unshift(project);
        if (automatic && request.postDataJSON().autoGenerate) {
          prompt = request.postDataJSON().brief.prompt;
          return route.fulfill({ status: 201, json: { project, creationId: "job_creation" } });
        }
        return route.fulfill({ status: 201, json: { project } });
      }
    }
    if (automatic && path === createdUrl + "/jobs/job_creation" && method === "GET") {
      if (automatic.ready) {
        planned = true;
        selectedIds = [plan.slots[0]!.id];
        runs = [{ id: jobId, planId, statusUrl, state: "queued", createdAt: recentProject.lastActivityAt }];
      }
      return route.fulfill({ json: { job: {
        state: automatic.ready ? "succeeded" : "running",
        request: { type: "workspace-creation/1", brief: { prompt, locale: "zh-CN" }, activityId: "ff290707-bcd9-47ff-ac73-66e5c0eda32a" },
        result: automatic.ready ? { batchId, planId } : null,
      } } });
    }
    if (path === `${createdUrl}/generation/asset-plans` && method === "POST") {
      planned = true;
      prompt = request.postDataJSON().prompt;
      return route.fulfill({ status: 201, json: { planId } });
    }
    const activity = path === createdUrl + "/generation/workspace-activity";
    if ((activity || path.endsWith("/generation/workspace-summary")) && method === "GET") {
      const projectId = path.split("/")[4];
      const project = projects.find(item => item.id === projectId) ??
        { ...recentProject, id: projectId, name: projectId };
      const latest = projectId === createdProjectId && planned ? { planId, plan, prompt, model: "browser-fixture" } : null;
      const done = runs.length > 0 && ++polls >= 2;
      const active = runs.length > 0 && !done;
      const selected = latest ? plan.slots.filter(slot => !runs.length || selectedIds.includes(slot.id)) : [];
      const totals = { planned: selected.length, generated: done ? selected.length : 0, passed: done ? selected.length : 0, pending: 0, failed: 0 };
      const visibleRuns = latest && runs.length ? runs : [];
      const report = fixtureSummary(project, { latest, plan: latest && { planId, plan, locale: "zh-CN" },
        batch: visibleRuns.length ? { id: batchId, state: done ? "succeeded" : "running", error: null, createdAt: recentProject.lastActivityAt,
          traceId: digest, reservedModelRuns: 0, reservedBytes: 2048, chunkCount: 1 } : null,
        jobs: visibleRuns.map(run => ({ id: run.id, ordinal: 0, state: done ? "succeeded" : "running", stage: "process", error: null })), runs: visibleRuns,
        variants: selected.map(slot => {
          const artifact = done ? outputs.find(output => output.id === slot.id)?.artifact ?? null : null;
          return { id: slot.id, planId, slot, status: done ? "passed" : "queued", artifact, originalRevisionId: artifact?.revisionId ?? null,
            automatic: false, hasCandidate: false, runId: visibleRuns[0]?.id ?? null, error: null };
        }), running: active && Boolean(latest), totals,
        groups: selected.length ? [{ ...totals, id: "prop", fileIds: done ? ["file_closed", "file_open"] : [] }] : [],
        next: done ? "delivery" : active ? "production" : "scope" });
      if (activity) return route.fulfill({ contentType: "text/event-stream", body: "retry: 250\ndata: " + JSON.stringify(report) + "\n\n" });
      return route.fulfill({ json: report });
    }
    if (path.endsWith("/release/intake") && method === "POST") return route.fulfill({ json: { autoProduction: false } });
    if (path.endsWith("/generation/plans") && method === "GET") return route.fulfill({ json: { plans: [] } });
    if (path.endsWith("/style-revisions")) return route.fulfill({ json: { versions: [], next: null } });
    if (path.endsWith("/exports")) return route.fulfill({ json: { exports: [] } });
    if (path.endsWith("/revision-plans") && method === "GET") return route.fulfill({ json: { plans: [] } });
    if (path.endsWith("/revisions")) return route.fulfill({ json: { revisions: [] } });
    if (path === createdUrl + "/generation/batches" && method === "POST") {
      selectedIds = request.postDataJSON().selections[0].slotIds;
      return route.fulfill({ status: 201, json: draft() });
    }
    if (path === createdUrl + "/generation/batches/" + batchId + "/preview") return route.fulfill({ json: draft() });
    if (path === createdUrl + "/generation/batches/" + batchId + "/confirm") {
      runs = [{ id: jobId, planId, statusUrl, state: "queued", createdAt: recentProject.lastActivityAt }];
      return route.fulfill({ status: 202, json: draft() });
    }
    if (path.startsWith(createdUrl + "/jobs/") && method === "GET") {
      const id = path.split("/").at(-1);
      const state = id === "job_repair" ? "running" : polls >= 2 ? "succeeded" : "running";
      return route.fulfill({ json: { job: { id, state, stage: "process", actions: { canCancel: state === "running" } } } });
    }
    if (path.endsWith("/generation/workspace") && method === "GET") {
      const project = projects.find(item => path === `/api/v1/projects/${item.id}/generation/workspace`);
      if (project) return route.fulfill({
        json: {
          project, runs: project.id === createdProjectId ? runs : [],
          plan: project.id === createdProjectId && planned
            ? { planId, plan, prompt, model: "browser-fixture", changes: null }
            : null,
        },
      });
    }
    if (path === `${createdUrl}/generation/asset-runs` && method === "POST") {
      runs = [{ id: jobId, planId, statusUrl, state: "queued", createdAt: recentProject.lastActivityAt }];
      return route.fulfill({ status: 202, json: { jobId, statusUrl } });
    }
    if (path === statusUrl && method === "GET" && runs.length) {
      const state = ++polls === 1 ? "running" : "succeeded";
      const job: Job = { id: jobId, state, stage: state === "running" ? "process" : "publish",
        result: state === "succeeded" ? { planId } : null, cancelRequested: false,
        actions: { canCancel: state === "running", canRetry: false } };
      runs[0].state = state;
      const slots = state === "succeeded" ? outputs : outputs.map(slot => ({ ...slot, artifact: null }));
      return route.fulfill({ json: { job, planId, slots } });
    }

    if (method === "GET" && path === statusUrl + "/qa") return route.fulfill({ json: {
      version: 1, jobId, planId, digest, state: "succeeded", findings: [],
      slots: plan.slots.map(slot => ({ id: slot.id, label: slot.spec.variant.label, assetKey: spec.key,
        assetName: spec.name, profile: spec.profile, requirement: slot.requirement, dependencies: [], state: "passed" })),
    } });
    if (method === "GET" && outputs.some(slot => path === `${createdUrl}/media/${slot.artifact?.fileId}`)) {
      return route.fulfill({ body: previewPng, contentType: "image/png" });
    }
    if (method === "GET" && path === `${createdUrl}/media/file_open/download` && url.searchParams.get("format") === "svg") {
      return route.fulfill({ body: downloadSvg, contentType: "image/svg+xml" });
    }
    return route.fulfill({ status: 404, json: { code: "not_found" } });
  });
}
