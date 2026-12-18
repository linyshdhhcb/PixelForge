import { expect, test } from "bun:test";
import { saveSettings } from "@/server/runtime-settings";
import { makeTestStudio } from "@/server/testing";
import { createProject, getStyleRevision } from "@/server/catalog/catalog";
import { changeReference, ReferenceInput } from "@/server/project-workspace/style-references";
import { createAssetPlan, lookupAssetPlan } from "@/server/generation/planning/asset-harness";
import { slotCacheKey } from "@/server/generation/production-cache";
import { PlanBrief } from "@/contracts/asset-plan";
import { createImage, fillRect, encodePng } from "@/lib/media/png";

test("Pi wire: structured only without consent, fresh approved image only on opt-in, frozen plan and scoped pixel cache", async () => {
  const s = makeTestStudio();
  const requests: string[] = [];
  const fixture = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(req) {
      const body = await req.text();
      requests.push(body);
      const json = JSON.parse(body);
      const tool = json.tools[0].function.name;
      const result =
        tool === "describe_style_reference"
          ? { lightFrom: "SE", view: "side", material: "matte paper" }
          : {
              summary: "paper",
              assets: [{ key: "sheet", name: "note", description: "small note", size: 32, profile: "prop" }],
            };
      const chunk = (delta: object, finish_reason: string | null = null) =>
        "data: " +
        JSON.stringify({
          id: "style-probe",
          object: "chat.completion.chunk",
          model: "probe",
          choices: [{ index: 0, delta, finish_reason }],
        }) +
        "\n\n";
      const reply = json.messages.some((m: { role: string }) => m.role === "tool")
        ? chunk({ content: "ok" }) + chunk({}, "stop")
        : chunk({
            tool_calls: [
              { index: 0, id: "tool-1", type: "function", function: { name: tool, arguments: JSON.stringify(result) } },
            ],
          }) + chunk({}, "tool_calls");
      return new Response(chunk({ role: "assistant" }) + reply + "data: [DONE]\n\n", {
        headers: { "content-type": "text/event-stream" },
      });
    },
  });
  try {
    const chat = { provider: "Fixture", baseUrl: fixture.url.href + "v1", modelId: "probe" };
    const first = saveSettings(s, { revision: null, chat: { ...chat, imageInput: false } });
    const p = createProject(s.db, s.clock, { name: "consent" });
    const image = createImage(28, 28);
    fillRect(image, 1, 1, 12, 16, [100, 50, 60, 255]);
    fillRect(image, 2, 2, 6, 9, [130, 90, 80, 255]);
    const png = Buffer.from(encodePng(image)).toString("base64");
    const change = (expected: string, allowExternal: boolean, askVision: boolean, lightFrom?: string) =>
      changeReference(
        s,
        p.id,
        ReferenceInput.parse({
          expected,
          source: {
            type: "upload",
            name: "unlisted.png",
            origin: "private credit",
            license: "private terms",
            png,
            allowExternal,
          },
          askVision,
          lightFrom,
          extract: true,
        }),
      );
    const v2 = (await change(p.activeStyleRevisionId!, true, true, "NE")).style;
    expect(requests).toHaveLength(0);
    expect(v2.payload.lighting.lightFrom).toBe("NE");
    saveSettings(s, { revision: first.revision, chat: { ...chat, imageInput: true } });
    const v3 = (await change(v2.id, false, false)).style;
    const brief = PlanBrief.parse({ prompt: "paper note", locale: "en" });
    const old = await createAssetPlan(s, p.id, brief);
    const key = (v: typeof old) =>
      slotCacheKey(v.plan.slots[0]!, { locale: "en", planner: { id: "probe", fingerprint: "local" } });
    const reuse = await createAssetPlan(s, p.id, brief, old.plan.intent);
    expect(key(reuse)).toBe(key(old));
    expect(requests.length).toBeGreaterThan(0);
    const wire = requests.join("");
    expect(wire).not.toContain("data:image/");
    expect(wire).not.toContain(png);
    expect(wire).not.toContain("private credit");
    expect(wire).not.toContain(v3.payload.references[0]!.revisionId);
    const v4 = (await change(v3.id, true, true)).style;
    expect(requests.join("")).toContain("data:image/png;base64," + png);
    expect(v4.payload.references[0]!.proof!.facts.suggestion?.lightFrom).toBe("SE");
    expect(v4.payload.lighting.lightFrom).toBe("NE");
    const n = requests.length;
    expect((await change(v4.id, true, true)).style.id).toBe(v4.id);
    expect(requests.length).toBe(n);
    const fresh = await createAssetPlan(s, p.id, brief, old.plan.intent);
    expect(key(fresh)).not.toBe(key(old));
    expect(lookupAssetPlan(s.db, p.id, old.planId).plan.slots[0]?.spec.styleGuide?.digest).toBe(v3.payloadDigest);
    expect(getStyleRevision(s.db, p.id, v3.id).payload.references[0]!.proof?.allowExternal).toBe(false);
  } finally {
    fixture.stop(true);
    s.cleanup();
  }
}, 15000);
