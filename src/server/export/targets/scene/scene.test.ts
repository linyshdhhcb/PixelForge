import { expect, test } from "bun:test";
import { SceneCommit, ScenePrepare, target } from "@/contracts/godot-scene";
import { readFileSync } from "node:fs";
import { sha256Hex } from "@/domain/manifest/verify-files";
import type { Prepared } from "@/contracts/godot-scene";
import { safePath, verifyProject } from "./project";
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
  expect(SceneCommit.safeParse({ profile: target, revisionIds: ["rev_x"], digest: "a".repeat(64), partition: 0 }).success).toBe(false);
});

test("D01 native scene verification binds the exact snapshot, revisions and allowed files", () => {
  const plan: Prepared = {
    profile: target, setId: "set_x", digest: "b".repeat(64), snapshot: "a".repeat(64),
    converter: "pixelforge.scene/1.0.0", revisionIds: ["rev_x"], dependencies: [],
    files: 1, bytes: 1, strategy: "single", versions: [],
  };
  const player = Buffer.from(readFileSync(new URL("./player.gd", import.meta.url), "utf8").replaceAll("\r\n", "\n"));
  const manifest = Buffer.from(JSON.stringify({
    profile: target, digest: plan.digest, snapshot: plan.snapshot, revisions: plan.revisionIds,
    files: [{ path: "player.gd", sha: sha256Hex(player) }],
  }));
  const files = [{ path: "player.gd", bytes: player, compress: true }, { path: "scene-manifest.json", bytes: manifest, compress: true }];
  const archive = {
    read: (path: string) => files.find(f => f.path === path)!.bytes,
    paths: files.map(f => f.path),
  };
  const verify = (pack = plan, zip = archive) => verifyProject(zip, pack, files);
  expect(() => verify()).not.toThrow();
  for (const patch of [{ snapshot: "c".repeat(64) }, { revisionIds: ["rev_new"] }, { digest: "d".repeat(64) }])
    expect(() => verify({ ...plan, ...patch })).toThrow();
  for (const path of ["reference.png", "log.json", "items/../private.png", "assets/local.txt", "another.gd"])
    expect(() => verify(plan, { ...archive, paths: [...archive.paths, path] })).toThrow();
  expect(() => verify(plan, { ...archive, read: p => p === "player.gd" ? Buffer.alloc(0) : archive.read(p) })).toThrow();
});
