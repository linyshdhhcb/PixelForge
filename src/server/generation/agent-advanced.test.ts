import { expect, test } from "bun:test";
import type { AssetSpec } from "@/contracts/asset-plan";
import { CornerTilesetPayload } from "@/contracts/world";
import { renderAgentAutotile } from "./agent-autotile";

const base: AssetSpec = { key: "fixture", name: "Fixture", profile: "tile", form: "tile", production: "autotile",
  description: "Drawing fixture for the Agent IR", size: 16, palette: { policy: "guided", colors: [] }, variant: { key: "default", label: "Default" } };
const rect = (x: number, y: number, w: number, h: number, color: string) => ({ op: "rect", x, y, w, h, color });
const terrain = { type: "agent-autotile/1", drawing: { materials: [
  { terrainId: "a", name: "A", color: "#496d49", ops: [rect(0, 0, 16, 16, "#496d49"), rect(3, 5, 2, 2, "#72995c"), rect(9, 11, 2, 1, "#72995c")] },
  { terrainId: "b", name: "B", color: "#256389", ops: [rect(0, 0, 16, 16, "#256389"), rect(4, 6, 3, 1, "#80bbbd"), rect(12, 9, 2, 2, "#80bbbd")] },
], transition: { profile: [0, 0.20, 0.48, 0.82, 1], width: 0.1, landRim: "#b8b26d", otherRim: "#3d88a4" } } };

test("compiles original autotile layers into all masks and checks both directions of every compatible pixel join", () => {
  const output = renderAgentAutotile(terrain, base);
  const payload = CornerTilesetPayload.parse(output.catalog?.payload);
  expect(payload.tiles.map(tile => tile.mask)).toEqual(Array.from({ length: 16 }, (_, index) => index));
  expect(payload.diagonals).toEqual({ mask5: "separate", mask10: "separate" });
  expect(output.metadata?.seams).toEqual({ compatibleJoins: 128, mismatches: 0 });
  expect(() => renderAgentAutotile({ ...terrain, drawing: { ...terrain.drawing, transition: { ...terrain.drawing.transition,
    profile: [0, 0.6, 0.1, 0.8, 1] } } }, base)).toThrow();
});
