import { expect, test } from "bun:test";
import { SceneCommit, ScenePrepare, target } from "@/contracts/godot-scene";
import { safePath } from "./project";
import { checkKind } from "./prepare";
import { CreateExportInput } from "../../exports";
test("Godot scene paths and asset kinds are closed lists", () => {
  for (const path of [
    "../bad",
    "C:/file.png",
    "texture.gd",
    "assets/../a.png",
    "a\\b.tres",
    "res://plugin.gd",
    "addons/x.exe",
    "foo\n.gd",
    "textures/中文.png",
  ]) {
    expect(() => safePath(path)).toThrow();
  }
  for (const path of ["hero.tscn", "animations/hero.tres", "player.gd", "project.godot", "scene-manifest.json"])
    expect(() => safePath(path)).not.toThrow();
  expect(() => checkKind("map", "tilemap", "rev_a")).not.toThrow();
  expect(() => checkKind("map", "other", "rev_a")).toThrow();
  expect(() => checkKind("constructor", "x", "rev_a")).toThrow();
});
test("the scene profile requires a frozen snapshot and is not a portable selection", () => {
  expect(ScenePrepare.safeParse({ profile: target }).success).toBe(true);
  expect(SceneCommit.safeParse({ profile: target, setId: "set_x" }).success).toBe(false);
  expect(
    SceneCommit.safeParse({ profile: target, setId: "set_x", digest: "a".repeat(64), script: "foo" }).success,
  ).toBe(false);
  expect(CreateExportInput.safeParse({ profile: target, revisionIds: ["rev_x"] }).success).toBe(false);
});
