import { readFileSync } from "node:fs";
import type { SceneSnapshot, SceneMotion, SceneSource } from "@/contracts/scene-preview";
import { target, type Prepared } from "@/contracts/godot-scene";
import { sha256Hex } from "@/domain/manifest/verify-files";
import type { WorkerDeps } from "../../../jobs/context";
import { read } from "../../../project-workspace/sets/world";
import { getRevision } from "../../../catalog/assets";
import { invariant } from "../../../project-workspace/sets/graph";
import type { PackageFile } from "../../package";

const script = readFileSync(new URL("./player.gd", import.meta.url), "utf8").replaceAll("\r\n", "\n");
const encode = (text: string) => new TextEncoder().encode(text);
export const runtimeHash = sha256Hex(encode(script));
const vec = (p: number[]) => "Vector2(" + p.join(", ") + ")";
const pathFor = (f: SceneSource) => {
  invariant(/^[a-f0-9]{64}$/.test(f.sha256), "scene_hash");
  return "assets/" + f.sha256 + ".png";
};
export function safePath(path: string) {
  invariant(
    /^(?:[a-z0-9_-]+\/)*[a-z0-9_-]+\.(?:tres|tscn|png|json|txt|md)$/.test(path) ||
      path === "project.godot" ||
      path === "player.gd",
    "invalid_native_path",
  );
}
function sprite(clips: Record<string, SceneMotion>) {
  const textures: string[] = [],
    frames: string[] = [],
    animations: string[] = [];
  for (const [key, m] of Object.entries(clips)) {
    invariant(/^(?:[NSWE]-(?:walk|idle|cast)|interact|cast)$/.test(key), "invalid_move");
    const id = "tex" + textures.length;
    textures.push(`[ext_resource type="Texture2D" path="res://${pathFor(m)}" id="${id}"]`);
    const parts = m.frames.map((f) => {
      const sub = "part" + frames.length;
      frames.push(`[sub_resource type="AtlasTexture" id="${sub}"]
atlas = ExtResource("${id}")
region = Rect2(${f.rect.join(",")})`);
      return `{"duration": ${f.durationMs}.0, "texture": SubResource("${sub}")}`;
    });
    animations.push(
      `{"frames":[${parts.join(",\n")}],"loop":${m.playback === "loop"},"name":&"${key}","speed":1000.0}`,
    );
  }
  return [
    '[gd_resource type="SpriteFrames" load_steps=' + (1 + textures.length + frames.length) + " format=3]",
    ...textures,
    ...frames,
    "[resource]\nanimations = [" + animations.join(",\n") + "]\n",
  ].join("\n\n");
}
export async function projectFiles(ctx: WorkerDeps, s: SceneSnapshot, plan: Prepared) {
  const files: PackageFile[] = [];
  const add = (path: string, text: string) => files.push({ path, bytes: encode(text), compress: true });
  const w = s.board.tile * s.board.columns,
    h = s.board.tile * s.board.rows;
  add(
    "project.godot",
    `config_version=5
[application]
config/name="PixelForge"
run/main_scene="res://Main.tscn"
config/features=PackedStringArray("4.3", "GL Compatibility")
[display]
window/size/viewport_width=${w}
window/size/viewport_height=${h}
window/size/window_width_override=${w * 3}
window/size/window_height_override=${h * 3}
window/stretch/mode="viewport"
window/stretch/scale_mode="integer"
[rendering]
renderer/rendering_method="gl_compatibility"
textures/canvas_textures/default_texture_filter=0
2d/snap/snap_2d_transforms_to_pixel=true
`,
  );
  add("player.gd", script);
  add(
    "README.md",
    `# PixelForge · Godot 4.3

用 Godot 4.3 导入 project.godot，按 F5 运行。方向键或 WASD 移动，门前按 E，空格施法，P 暂停或恢复。
Import project.godot in Godot 4.3 and press F5. Arrows or WASD move, E interacts by the door, Space casts, P pauses.
Edit animations in animations/*.tres. Frame durations use milliseconds at 1000 fps. The player reads these resources directly.
scene.json contains placement and source references. scene-manifest.json maps revisions to textures, animations and nodes.
manifest.json is the separate portable-v1 package. The fixed runtime uses the PixelForge MIT license.
素材授权独立于软件许可。使用和再发布前请核实项目素材权利。导出不授予第三方素材的再分发许可。
Asset rights are separate from the MIT runtime. Confirm rights before redistribution.\n`,
  );
  add("LICENSE.txt", readFileSync(new URL("../../../../../LICENSE", import.meta.url), "utf8"));
  const { versions: _v, candidate: _c, ...frozen } = s;
  add("scene.json", JSON.stringify(frozen));
  const ext = ['[ext_resource type="Script" path="res://player.gd" id="code"]'];
  const nodes = ['[node name="Stage" type="Node2D"]\ntexture_filter = 1\nscript = ExtResource("code")'];
  const mapping: {
    revisionId: string;
    fileId: string;
    sha: string;
    texture: string;
    node: string;
    resource?: string;
    action?: string;
  }[] = [];
  async function bind(src: SceneSource, node: string, resource?: string, action?: string) {
    const path = pathFor(src);
    if (!files.some((f) => f.path === path)) {
      const rev = getRevision(ctx.db, s.projectId, src.revisionId),
        f = rev.files.find((f) => f.id === src.fileId);
      invariant(f?.mime === "image/png" && f.sha256 === src.sha256, "scene_texture_missing");
      files.push({ path, bytes: await read(ctx, rev, f.fileKey), compress: false });
    }
    mapping.push({
      revisionId: src.revisionId,
      fileId: src.fileId,
      sha: src.sha256,
      texture: path,
      node,
      resource,
      action,
    });
  }
  for (const [i, rect] of s.board.planes.entries()) {
    const name = i ? "Roads" : "Terrain";
    await bind(s.board, name);
    if (i === 0) ext.push(`[ext_resource type="Texture2D" path="res://${pathFor(s.board)}" id="board"]`);
    nodes.push(`[node name="${name}" type="Sprite2D" parent="."]
texture = ExtResource("board")
centered = false
region_enabled = true
region_rect = Rect2(${rect.join(",")})`);
  }
  for (const [i, obj] of s.objects.entries()) {
    const name = "Object" + i;
    await bind(obj, name);
    ext.push(`[ext_resource type="Texture2D" path="res://${pathFor(obj)}" id="obj${i}"]`);
    nodes.push(`[node name="${name}" type="Sprite2D" parent="."]
texture = ExtResource("obj${i}")
position = ${vec(obj.offset)}
z_index = ${obj.occlusion}
centered = false`);
  }
  const door = s.objects.find((o) => o.door)!;
  for (const [node, clips, pos, z, first, scale] of [
    ["Hero", s.moves, s.board.entry, s.board.entry[1] + 1, "N-idle", 1],
    ["Prop", { interact: s.interaction }, s.interaction.at, door.occlusion, "interact", 1 / s.interaction.divisor],
    ["Spell", { cast: s.spell }, s.board.entry, h + 2, "cast", 1],
  ] as const) {
    const resource = "animations/" + node.toLowerCase() + ".tres";
    for (const [key, clip] of Object.entries(clips)) await bind(clip, node, resource, key);
    add(resource, sprite(clips));
    ext.push(`[ext_resource type="SpriteFrames" path="res://${resource}" id="${node}"]`);
    const pivot = (clips as Record<string, SceneMotion>)[first]!.pivot;
    nodes.push(`[node name="${node}" type="AnimatedSprite2D" parent="."]
sprite_frames = ExtResource("${node}")
animation = &"${first}"
position = ${vec([pos[0] - Math.round(pivot[0] * scale), pos[1] - Math.round(pivot[1] * scale)])}
scale = ${vec([scale, scale])}
centered = false
visible = ${node !== "Spell"}
z_index = ${z}`);
  }
  const t = s.board.tile;
  ext.push(`[sub_resource type="RectangleShape2D" id="tile"]\nsize = Vector2(${t},${t})`);
  nodes.push('[node name="Collision" type="StaticBody2D" parent="."]');
  s.board.blocked.forEach(([x, y], i) =>
    nodes.push(`[node name="Cell${i}" type="CollisionShape2D" parent="Collision"]
position = ${vec([(x + 0.5) * t, (y + 0.5) * t])}
shape = SubResource("tile")`),
  );
  add("Main.tscn", [`[gd_scene load_steps=${1 + ext.length} format=3]`, ...ext, ...nodes].join("\n\n") + "\n");
  const index = {
    version: 1,
    profile: target,
    digest: plan.digest,
    snapshot: s.digest,
    setId: s.setId,
    converter: plan.converter,
    revisions: plan.revisionIds,
    dependencies: plan.dependencies,
    mapping,
    files: files.map((f) => ({ path: f.path, sha: sha256Hex(f.bytes) })),
  };
  add("scene-manifest.json", JSON.stringify(index, null, 2));
  for (const f of files) safePath(f.path.toLowerCase());
  return files;
}
export function verifyProject(
  archive: { read: (path: string) => Uint8Array; paths: string[] },
  pack: Prepared,
  expected: PackageFile[],
) {
  const index = JSON.parse(new TextDecoder().decode(archive.read("scene-manifest.json")));
  invariant(
    index.profile === target &&
      index.digest === pack.digest &&
      index.snapshot === pack.snapshot &&
      index.files.length === expected.length - 1,
    "scene_manifest",
  );
  invariant(
    index.revisions.join() === pack.revisionIds.join() && sha256Hex(archive.read("player.gd")) === runtimeHash,
    "invalid_scene_revisions",
  );
  for (const file of expected)
    invariant(sha256Hex(archive.read(file.path)) === sha256Hex(file.bytes), "archive_mismatch");
  for (const f of index.files) invariant(sha256Hex(archive.read(f.path)) === f.sha, "scene_integrity");
  for (const path of archive.paths) {
    if (expected.some((e) => e.path === path)) continue;
    invariant(
      path === "manifest.json" || /^(?:characters|items|maps|tilesets|vfx)\/[a-z0-9_-]+\.png$/i.test(path),
      "unknown_source_file",
    );
  }
}
