import { expect, test } from "bun:test";
import { engineCatalog } from "./engine-sdk";
import { agentArtEngine } from "./registry";
import type { AssetSpec } from "@/contracts/asset-plan";

test("registration separates executable history from available plugins", () => {
  const plugin = { ...agentArtEngine, id: "extension", version: "2", supports: () => true };
  const prior = { ...plugin, version: "1" };
  const catalog = engineCatalog([plugin], [prior]);
  const spec = {} as AssetSpec;
  expect(catalog.select(spec, "extension")).toBe(plugin);
  expect(catalog.select(spec, "missing")).toBeUndefined();
  expect(catalog.lookup("extension", "1")).toBe(prior);
  expect(catalog.active).toEqual([plugin]);
  expect(() => engineCatalog([plugin], [plugin])).toThrow("duplicate");
});
