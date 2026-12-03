import type { ManifestEntry } from "@/contracts";
import type { Rect } from "@/contracts/common";
import { tx } from "@/i18n/locales";
import { DomainFailure } from "../../errors";
import type { PackageFile } from "../package";
import type { ExportTarget, TargetInput } from "../target";

type Point = readonly [number, number];
type Entry<F extends ManifestEntry["family"], K extends string> = Extract<ManifestEntry, { family: F; kind: K }>;
type Preview = { path: string; label: string; bounds: Rect };

const quote = (text: string) => JSON.stringify(text.replaceAll("\0", "\uFFFD"));
const vec = ([x, y]: Point) => `Vector2(${x}, ${y})`;
const veci = ([x, y]: Point) => `Vector2i(${x}, ${y})`;
const meta = (key: string, value: unknown) => `metadata/${key} = ${JSON.stringify(value)}`;
const nodeName = (id: string) => id.replace(/[^a-z0-9_-]/gi, "_");
const pointFilter = "texture_filter = 1";
const encoder = new TextEncoder();

// Godot text resources share external dependencies and list subresources in
// dependency order before writing the native scene tree or resource body.
class Document {
  private external = new Map<string, { type: string; ref: string }>();
  private internal: string[] = [];
  private textures = new Map<string, string>();
  readonly nodes: string[] = [];

  ext(type: string, path: string) {
    const existing = this.external.get(path);
    if (existing) return `ExtResource(${existing.ref})`;
    const ref = quote(`ext_${this.external.size + 1}`);
    this.external.set(path, { type, ref });
    return `ExtResource(${ref})`;
  }

  sub(type: string, properties: string[]) {
    const ref = quote(`${type}_${this.internal.length + 1}`);
    this.internal.push(`[sub_resource type=${quote(type)} id=${ref}]\n${properties.join("\n")}`);
    return `SubResource(${ref})`;
  }

  texture(path: string, rect: Rect) {
    const key = `${path}:${rect.join(",")}`;
    let ref = this.textures.get(key);
    if (!ref) {
      ref = this.sub("AtlasTexture", [`atlas = ${this.ext("Texture2D", path)}`, `region = Rect2(${rect.join(", ")})`, "filter_clip = true"]);
      this.textures.set(key, ref);
    }
    return ref;
  }

  node(name: string, type: string, parent: string | null, props: string[], groups?: string) {
    const where = parent === null ? "" : ` parent=${quote(parent)}`;
    this.nodes.push(`[node name=${quote(name)} type=${quote(type)}${where}${groups ? ` groups=[${quote(groups)}]` : ""}]\n${props.join("\n")}`);
  }

  instance(name: string, parent: string, path: string, props: string[]) {
    this.nodes.push(`[node name=${quote(name)} parent=${quote(parent)} instance=${this.ext("PackedScene", path)}]\n${props.join("\n")}`);
  }

  serialize(type?: string, properties: string[] = []) {
    const steps = this.external.size + this.internal.length + 1;
    const header = type ? `gd_resource type=${quote(type)}` : "gd_scene";
    return [
      `[${header}${steps > 1 ? ` load_steps=${steps}` : ""} format=3]`,
      ...Array.from(this.external, ([path, { type, ref }]) => `[ext_resource type=${quote(type)} path=${quote(`res://${path}`)} id=${ref}]`),
      ...this.internal,
      ...(type ? [`[resource]\n${properties.join("\n")}`] : this.nodes),
    ].join("\n\n") + "\n";
  }
}

class GodotProject {
  readonly files: PackageFile[] = [];
  readonly previews: Preview[] = [];
  private entries = new Map<string, { entry: ManifestEntry; stem: string }>();
  private images = new Map<string, { sourcePath: string; path: string }>();
  private source: Map<string, Uint8Array>;
  private copied = new Set<string>();

  constructor(private input: TargetInput) {
    this.source = new Map(input.sourceFiles.map((file) => [file.path, file.bytes]));
    input.manifest.entries.forEach((entry, i) => this.entries.set(entry.revisionId, { entry, stem: `${i + 1}-${nodeName(entry.revisionId)}` }));
    input.manifest.files.forEach((file, i) => {
      if (file.mime === "image/png") this.images.set(file.fileId, { sourcePath: file.path, path: `media/source/${i + 1}-${nodeName(file.fileId)}.png` });
    });
  }

  add(path: string, contents: string | Uint8Array) {
    this.files.push({ path: `godot/${path}`, bytes: typeof contents === "string" ? encoder.encode(contents) : contents, compress: typeof contents === "string" });
  }

  private image(fileId: string) {
    const file = this.images.get(fileId);
    const bytes = file && this.source.get(file.sourcePath);
    if (!file || !bytes) throw new Error(`Missing Godot raster: ${fileId}`);
    return { path: file.path, bytes };
  }

  private copyImage(path: string, bytes: Uint8Array) {
    if (this.copied.has(path)) return;
    this.copied.add(path);
    this.add(path, bytes);
  }

  sprite(doc: Document, name: string, parent: string, fileId: string, rect: Rect, position: Point, props: string[] = []) {
    const { path, bytes } = this.image(fileId);
    this.copyImage(path, bytes);
    doc.node(name, "Sprite2D", parent, ["centered = false", `position = ${vec(position)}`, `texture = ${doc.texture(path, rect)}`, ...props]);
  }

  private document(entry: ManifestEntry, name: string, metadata: string[]) {
    const doc = new Document();
    doc.node(name, "Node2D", null, [pointFilter, meta("revision_id", entry.revisionId), ...metadata]);
    return doc;
  }

  still(entry: ManifestEntry, name: string, stamp: { fileId: string; rect: Rect; sourceOffset: Point }, size: Point, pivot: Point, props: string[]) {
    const { stem } = this.entries.get(entry.revisionId)!;
    const doc = this.document(entry, nodeName(name), [`metadata/logical_size = ${veci(size)}`, `metadata/pivot = ${veci(pivot)}`, ...props]);
    const [x, y] = stamp.sourceOffset;
    this.sprite(doc, "Art", ".", stamp.fileId, stamp.rect, [x - pivot[0], y - pivot[1]]);
    const path = `scenes/${stem}-${name}.tscn`;
    this.add(path, doc.serialize());
    this.previews.push({ path, label: `${entry.name ?? entry.assetId} · ${name}`, bounds: [-pivot[0], -pivot[1], ...size] });
  }

  clip(entry: Entry<"character", "clip">) {
    const { stem } = this.entries.get(entry.revisionId)!;
    const clip = entry.payload;
    const doc = this.document(entry, "Clip", [
      `metadata/logical_size = ${veci(clip.logicalSize)}`, `metadata/pivot = ${veci(clip.pivot)}`,
      meta("playback", clip.playback), meta("events", clip.events), meta("direction", clip.direction),
    ]);
    const [px, py] = clip.pivot;
    const [w, h] = clip.logicalSize;
    let minX = 0, minY = 0, maxX = w, maxY = h;
    clip.frames.forEach((frame, i) => {
      const name = `Frame_${i + 1}`;
      const [ox, oy] = frame.rootOffset;
      minX = Math.min(minX, ox);
      minY = Math.min(minY, oy);
      maxX = Math.max(maxX, ox + w);
      maxY = Math.max(maxY, oy + h);
      doc.node(name, "Node2D", ".", [
        `visible = ${i === 0}`, `position = ${vec(frame.rootOffset)}`,
        meta("frame_id", frame.frameId), meta("sockets", frame.sockets),
      ]);
      frame.layers.forEach((layer, li) => this.sprite(doc, `Layer_${li + 1}_${nodeName(layer.partId)}`, name, layer.fileId, layer.rect, [layer.offset[0] - px, layer.offset[1] - py], [meta("part_id", layer.partId)]));
    });

    // Step visibility switches the whole authored stack atomically. Godot 4.3
    // has no SpriteFrames ping-pong; repeat interior frames in reverse so that
    // the two endpoints keep exactly their authored duration per cycle.
    const order = clip.frames.map((_, i) => i);
    if (clip.playback === "ping_pong") for (let i = order.length - 2; i > 0; i--) order.push(i);
    const keys = clip.frames.map((_, i) => ({ times: [0], values: [i === 0] }));
    let elapsed = 0;
    order.forEach((i, step) => {
      if (step > 0) {
        const hidden = keys[order[step - 1]!]!;
        hidden.times.push(elapsed / 1000);
        hidden.values.push(false);
        keys[i]!.times.push(elapsed / 1000);
        keys[i]!.values.push(true);
      }
      elapsed += clip.frames[i]!.durationMs;
    });
    const animation = doc.sub("Animation", [
      `resource_name = ${quote(clip.action)}`, `length = ${elapsed / 1000}`, `loop_mode = ${clip.playback === "once" ? 0 : 1}`, "step = 0.001",
      ...keys.flatMap(({ times, values }, i) => [
        `tracks/${i}/type = "value"`, `tracks/${i}/path = NodePath("Frame_${i + 1}:visible")`,
        `tracks/${i}/interp = 0`, `tracks/${i}/loop_wrap = false`,
        `tracks/${i}/keys = {"times": PackedFloat32Array(${times.join(", ")}), "update": 0, "values": [${values.join(", ")}]}`,
      ]),
    ]);
    const library = doc.sub("AnimationLibrary", [`_data = {&${quote(clip.action)}: ${animation}}`]);
    doc.node("AnimationPlayer", "AnimationPlayer", ".", [`libraries = {&"": ${library}}`, `autoplay = ${quote(clip.action)}`]);
    const path = `scenes/${stem}.tscn`;
    this.add(path, doc.serialize());
    this.previews.push({ path, label: entry.name ?? entry.assetId, bounds: [minX - px, minY - py, maxX - minX, maxY - minY] });
  }

  gallery() {
    this.add("project.godot", `config_version=5\n\n[application]\nconfig/name=${quote(this.input.projectName)}\nrun/main_scene="res://gallery.tscn"\nconfig/features=PackedStringArray("4.3", "GL Compatibility")\n\n[display]\nwindow/size/viewport_width=920\nwindow/size/viewport_height=640\n\n[rendering]\nrenderer/rendering_method="gl_compatibility"\nrenderer/rendering_method.mobile="gl_compatibility"\ntextures/default_filters/use_nearest_mipmap_filter=false\nenvironment/defaults/default_clear_color=Color(0.12, 0.14, 0.17, 1)\n`);
    const doc = new Document();
    doc.node("Gallery", "ScrollContainer", null, ["anchors_preset = 15", "anchor_right = 1.0", "anchor_bottom = 1.0", "horizontal_scroll_mode = 0", pointFilter]);
    doc.node("Assets", "Control", ".", [`custom_minimum_size = ${vec([880, Math.ceil(this.previews.length / 2) * 308 + 20])}`]);
    this.previews.forEach(({ path, label, bounds: [left, top, w, h] }, i) => {
      const x = 16 + (i % 2) * 440;
      const y = 12 + Math.floor(i / 2) * 308;
      const fit = Math.min(400 / w, 258 / h, 4);
      const scale = fit >= 1 ? Math.floor(fit) : fit;
      doc.node(`Title_${i + 1}`, "Label", "Assets", [`offset_left = ${x}`, `offset_top = ${y}`, `offset_right = ${x + 410}`, `text = ${quote(label)}`, "text_overrun_behavior = 3"]);
      doc.instance(`Preview_${i + 1}`, "Assets", path, [`position = ${vec([x - left * scale, y + 28 - top * scale])}`, `scale = ${vec([scale, scale])}`]);
    });
    this.add("gallery.tscn", doc.serialize());
  }
}

function problem(entry: ManifestEntry) {
  if (entry.family === "item" || (entry.family === "character" && (entry.kind === "base" || entry.kind === "clip"))) return null;
  return tx(`Godot não converte ${entry.family}/${entry.kind} para um recurso nativo`, `Godot does not convert ${entry.family}/${entry.kind} to a native resource`);
}

export const godotTarget: ExportTarget = {
  problem,
  build(input) {
    const project = new GodotProject(input);
    for (const entry of input.manifest.entries) {
      if (!input.selected.has(entry.revisionId)) continue;
      input.signal.throwIfAborted();
      const issue = problem(entry);
      if (issue) throw new DomainFailure("coverage_incomplete", issue, { revisionId: entry.revisionId });
      if (entry.family === "character" && entry.kind === "base") {
        const payload = entry.payload;
        for (const view of payload.views) project.still(entry, view.direction, view, payload.logicalSize, payload.groundOrigin, [
          meta("direction", view.direction), meta("state", payload.state), ...(payload.orientation ? [meta("orientation", payload.orientation)] : []),
        ]);
      } else if (entry.family === "character" && entry.kind === "clip") {
        project.clip(entry);
      } else if (entry.family === "item") {
        for (const rep of entry.payload.representations) project.still(entry, `${rep.role}-${rep.state}`, rep, rep.logicalSize, rep.pivot, [
          meta("item_key", entry.payload.itemKey), meta("role", rep.role), meta("state", rep.state),
        ]);
      }
    }
    project.gallery();
    return project.files;
  },
};
