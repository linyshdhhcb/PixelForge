import assert from "node:assert/strict";
import { test } from "node:test";
import { matchesCurrent } from "./revision-files";
import type { Artifact } from "./sheet";

const common = {
  title: "Lamp", assetId: "lamp", revisionId: "rev-1",
  width: 64, height: 64, fileId: "cover", sha256: "1".repeat(64), bytes: 512,
};
const entry = (fileKey: string, id: string, n: string) => ({ fileKey, id, sha256: n.repeat(64) });

test("scene and studio verify every file of the displayed voxel revision", () => {
  const files = [
    entry("prop", "cover", "1"), entry("metadata", "views", "2"), entry("atlas", "atlas", "3"),
    entry("glb-model", "glb", "4"), entry("vox-source", "vox", "5"), entry("voxel-recipe", "recipe", "6"),
  ];
  const a: Artifact = {
    ...common, metadataFileId: "views", metadataSha256: "2".repeat(64),
    auxiliary: [{ key: "atlas", width: 512, height: 64, fileId: "atlas", sha256: "3".repeat(64), bytes: 8192 }],
    modelFiles: [
      { format: "glb", fileId: "glb", sha256: "4".repeat(64), bytes: 4096 },
      { format: "vox", fileId: "vox", sha256: "5".repeat(64), bytes: 2048 },
      { format: "voxel-recipe", fileId: "recipe", sha256: "6".repeat(64), bytes: 1024 },
    ],
  };
  assert.ok(matchesCurrent(a, { files: [...files].reverse() }));
  for (const file of files) {
    const rest = files.filter(f => f !== file);
    assert.equal(matchesCurrent(a, { files: rest }), false, file.fileKey);
    for (const change of [{ id: "another" }, { sha256: "7".repeat(64) }, { fileKey: "wrong" }]) {
      assert.equal(matchesCurrent(a, { files: [...rest, { ...file, ...change }] }), false, file.fileKey);
    }
  }
});

test("a different source file cannot authorize the current Aseprite download", () => {
  const sourceFiles = [{ format: "aseprite" as const, fileId: "editable", sha256: "8".repeat(64), bytes: 1024 }];
  const a = { ...common, sourceFiles };
  const png = entry("prop", "cover", "1");
  assert.ok(matchesCurrent(a, { files: [png, entry("aseprite-source", "editable", "8")] }));
  assert.equal(matchesCurrent(a, { files: [png, entry("aseprite-source", "earlier", "8")] }), false);
  assert.equal(matchesCurrent(a, { files: [] }), false);
});
