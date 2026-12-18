import { expect, test } from "bun:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { createHash } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { buildApi } from "@/server/api";
import { createProject } from "@/server/catalog/catalog";
import { makeTestStudio } from "@/server/testing";
import { useLegacyEngineFixtures } from "@/server/generation/engines/legacy/legacy-engines.fixture";
import type { QualityReport, RepairPlanView } from "@/contracts/library-view";
import { PixelForgeClient, type CommandInput } from "./index";

test("CLI, MCP and SDK share real output, quality checks, repair and project isolation", async () => {
  const studio = makeTestStudio();
  const restoreEngines = useLegacyEngineFixtures();
  const app = buildApi(studio);
  const project = createProject(studio.db, studio.clock, { name: "Headless delivery" });
  const foreign = createProject(studio.db, studio.clock, { name: "Other session" });
  const origin = await app.listen({ host: "127.0.0.1", port: 0 });
  const env = { PIXELFORGE_API_ORIGIN: origin, PIXELFORGE_MCP_PROJECT_ID: project.id };
  const mcp = new Client({ name: "pixelforge-delivery-test", version: "1.0.0" });
  const transport = new StdioClientTransport({ command: process.execPath, args: ["src/client/mcp.ts"], env });
  try {
    const sdk = new PixelForgeClient(project.id, origin);
    await mcp.connect(transport);
    const { tools } = await mcp.listTools();
    expect(tools.map(tool => tool.name)).toContain("asset.repair");
    expect(tools.find(tool => tool.name === "asset.plan")!.inputSchema.properties).not.toHaveProperty("intent");
    const brief = {
      prompt: "Make a cat facing north and south", locale: "en",
      intent: { summary: "Cat walking", assets: [{ key: "cat", name: "Amber cat", profile: "character",
        production: "creature", archetype: "cat", description: "an amber cat", size: 32,
        directions: ["N", "S"], actions: ["walk"],
      }] },
    } satisfies CommandInput<"asset.plan">;
    const { planId, plan } = await sdk.invoke("asset.plan", brief) as {
      planId: string; plan: { digest: string; slots: { id: string }[] };
    };
    const north = "cat:n-walk";
    const south = "cat:s-walk";
    expect(plan.slots.map(slot => slot.id).sort()).toEqual([north, south]);
    const queued = await sdk.invoke("asset.generate", {
      planId, digest: plan.digest, slotIds: [north], modelRuns: 0, idempotencyKey: "north",
    }) as { jobId: string };
    expect(await studio.runner().runOnce()).toBe(true);
    const report = await sdk.invoke("asset.validate", { jobId: queued.jobId }) as QualityReport;
    expect(report.findings.map(item => [item.slotId, item.code])).toEqual([[south, "missing_variant"]]);
    const repair = { jobId: queued.jobId, slotIds: [south] };
    expect((await sdk.invoke("asset.repair-plan", repair) as RepairPlanView).affected).toEqual([south]);
    const result = await mcp.callTool({ name: "asset.repair", arguments: { ...repair, idempotencyKey: "repair-south" } });
    expect(result.isError).toBeUndefined();
    const body = result.content as Array<{ type: "text"; text: string }>;
    const { jobId } = JSON.parse(body[0]!.text);
    expect(await sdk.invoke("asset.repair", { ...repair, idempotencyKey: "repair-south" })).toMatchObject({ jobId, created: false });
    expect(await studio.runner().runOnce()).toBe(true);
    expect((await sdk.invoke("asset.validate", { jobId }) as QualityReport).findings).toEqual([]);
    const search = await sdk.invoke("asset.search", { q: "Amber cat", family: "character", status: "approved" }) as {
      assets: { id: string; coverFileId: string }[];
    };
    expect(search.assets).toHaveLength(2);
    const southRun = await sdk.invoke("job.events", { jobId }) as {
      slots: { artifact: { assetId: string; fileId: string; sha256: string; revisionId: string } }[];
    };
    const artifact = southRun.slots[0]!.artifact;
    const png = await sdk.image({ fileId: artifact.fileId });
    expect(png.headers.get("content-type")).toBe("image/png");
    expect(createHash("sha256").update(Buffer.from(await png.arrayBuffer())).digest("hex")).toBe(artifact.sha256);
    const cli = Bun.spawn([process.execPath, "src/client/cli.ts", project.id, "job.get", JSON.stringify({ jobId })],
      { env, stdout: "pipe", stderr: "pipe" });
    expect(await cli.exited).toBe(0);
    expect(JSON.parse(await new Response(cli.stdout).text())).toEqual(await sdk.invoke("job.get", { jobId }));
    const arg={assetId:artifact.assetId,revisionId:artifact.revisionId};
    const history=await sdk.invoke("asset.revisions",arg);
    expect(history.activeId).toBe(artifact.revisionId);
    const command=Bun.spawn([process.execPath,"src/client/cli.ts",project.id,"asset.revisions",JSON.stringify(arg)],{env,stdout:"pipe",stderr:"pipe"});
    expect(JSON.parse(await new Response(command.stdout).text())).toEqual(history);
    expect(await command.exited).toBe(0);
    expect(JSON.stringify((await mcp.callTool({name:"asset.revisions",arguments:arg})).content)).toContain(artifact.revisionId);
    const detail = await mcp.callTool({ name: "asset.get", arguments: { assetId: artifact.assetId } });
    expect(JSON.stringify(detail.content)).toContain(artifact.revisionId);
    expect(await sdk.invoke("asset.download", { fileId: artifact.fileId })).toMatchObject({ mime: "image/png" });
    await expect(new PixelForgeClient(foreign.id, origin).image({ fileId: artifact.fileId })).rejects.toMatchObject({ status: 404 });
    expect((await mcp.callTool({ name: "asset.get", arguments: { assetId: "../outside" } })).isError).toBe(true);

    const expected=(await sdk.invoke("project.describe",{})).style!.id;
    const source={type:"revision" as const,id:artifact.revisionId,origin:"test creator",license:"project only"};
    const applied=await sdk.invoke("project.style",{expected,source});
    expect(applied.style.payload.references[0]?.proof?.allowExternal).toBe(false);
    const denied=await mcp.callTool({name:"project.style",arguments:{expected:applied.style.id,source:{...source,allowExternal:true}}});
    expect(denied.isError).toBe(true);
    const changed=await mcp.callTool({name:"project.style",arguments:{expected:applied.style.id,source:{type:"rules"},instruction:"Soft upper rim"}});
    expect(changed.isError).not.toBe(true);
    const current=(await sdk.invoke("project.describe",{})).style!;
    expect(current.payload.guide?.rules).toContain("Soft upper rim");
    const removal={expected:current.id,source:{type:"remove",id:artifact.revisionId}};
    const remove=Bun.spawn([process.execPath,"src/client/cli.ts",project.id,"project.style",JSON.stringify(removal)],{env,stdout:"pipe",stderr:"pipe"});
    expect(JSON.parse(await new Response(remove.stdout).text()).style.payload.references).toEqual([]);
    expect(await remove.exited).toBe(0);
    await writeFile(studio.blobs.pathFor(artifact.sha256), "corrupted asset file");
    expect((await sdk.invoke("asset.validate", { jobId })).findings).toContainEqual(expect.objectContaining({
      code: "missing_or_invalid_files", slotId: south,
    }));
    const recovered = await sdk.invoke("asset.repair", { jobId, slotIds: [south], idempotencyKey: "restore-cas" });
    expect(await studio.runner().runOnce()).toBe(true);
    expect(await studio.blobs.verify(artifact.sha256)).toBe(true);
    expect((await sdk.invoke("asset.validate", { jobId: recovered.jobId })).findings).toEqual([]);
  } finally {
    restoreEngines();
    await mcp.close();
    await app.close();
    studio.cleanup();
  }
}, 30_000);
