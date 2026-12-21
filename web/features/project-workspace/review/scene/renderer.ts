import {
  advance,
  control,
  delta,
  duration,
  initial,
  near,
  pose,
  track,
  type SceneState,
  type Control,
} from "../../../../../src/domain/scenes/playback";
import type { SceneMotion, SceneSnapshot, SceneSource } from "../../../../../src/contracts/scene-preview";
import { media } from "../../project-shell";
import { online, sampleFile } from "../../../../shared/demo";
import { requestApi } from "../../../../shared/api-client";

export type Loaded = { s: SceneSnapshot; images: Map<string, ImageBitmap>; release: () => void };
export type Selection = { source: SceneSource; time: number; frame: number; action: string };
export const counts = { loops: 0, listeners: 0, bitmaps: 0 };
export async function loadImages(s: SceneSnapshot, signal: AbortSignal) {
  const images = new Map<string, ImageBitmap>();
  const release = () => {
    for (const img of images.values()) {
      img.close();
      counts.bitmaps--;
    }
    images.clear();
  };
  const inputs = [s.board, ...s.objects, s.spell, s.interaction, ...Object.values(s.moves)];
  const unique = [...new Map(inputs.map((f) => [f.sha256, f])).values()];
  const runs = await Promise.allSettled(
    unique.map(async (f) => {
      const response = online ? await fetch(sampleFile(f.fileId), { signal }) : await requestApi(media(s.projectId, f.fileId), { signal });
      if (!response.ok) throw Error("missing_file");
      const bytes = await response.arrayBuffer();
      const hash = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)), (v) =>
        v.toString(16).padStart(2, "0"),
      ).join("");
      if (hash !== f.sha256) throw Error("invalid_checksum");
      signal.throwIfAborted();
      const bitmap = await createImageBitmap(new Blob([bytes], { type: "image/png" }));
      if (signal.aborted || bitmap.width !== f.size[0] || bitmap.height !== f.size[1]) {
        bitmap.close();
        throw Error("image_dimensions");
      }
      images.set(hash, bitmap);
      counts.bitmaps++;
    }),
  );
  if (signal.aborted || runs.some((r) => r.status === "rejected")) {
    release();
    throw Error("missing_or_corrupt_image");
  }
  return { s, images, release };
}
type Box = Selection & { left: number; top: number; width: number; height: number };
const keys: Record<string, Control> = {
  ArrowRight: "E",
  ArrowLeft: "W",
  ArrowDown: "S",
  ArrowUp: "N",
  KeyW: "N",
  KeyS: "S",
  KeyA: "W",
  KeyD: "E",
  KeyE: "interact",
  Space: "cast",
};
export type SceneEngine = ReturnType<typeof engine>;
export function engine(
  canvas: HTMLCanvasElement,
  notify: (nearby: boolean) => void,
  onPause: (paused: boolean) => void,
) {
  const ctx = canvas.getContext("2d", { alpha: false });
  if (!ctx) throw Error("canvas");
  const context = ctx;
  let ready: Loaded | undefined,
    v: SceneState,
    boxes: Box[] = [],
    raf: number | undefined,
    last = 0,
    paused = matchMedia("(prefers-reduced-motion: reduce)").matches,
    close = false,
    held: string | undefined;
  function fit() {
    if (!ready || !canvas.parentElement || !canvas.parentElement.clientWidth) return;
    const ratio = devicePixelRatio || 1,
      available = canvas.parentElement.clientWidth;
    const scale = Math.max(1, Math.floor(Math.min(available / canvas.width, 460 / canvas.height) * ratio));
    canvas.style.width = (canvas.width * scale) / ratio + "px";
    canvas.style.height = (canvas.height * scale) / ratio + "px";
  }
  function draw() {
    if (!ready) return;
    const { s, images } = ready;
    const b = s.board;
    boxes = [];
    context.imageSmoothingEnabled = false;
    if (b.size[0] === b.tile && b.size[1] === b.tile) {
      const pattern = context.createPattern(images.get(b.sha256)!, "repeat");
      if (pattern) {
        context.fillStyle = pattern;
        context.fillRect(0, 0, canvas.width, canvas.height);
      }
    } else for (const plane of b.planes) context.drawImage(images.get(b.sha256)!, ...plane, 0, 0, plane[2], plane[3]);
    const layers: { depth: number; paint: () => void }[] = [];
    const clip = (m: SceneMotion, x: number, y: number, time: number, action: string) => {
      const {
        frame: { rect },
        index,
      } = pose(m, time);
      const divisor = m === s.interaction ? s.interaction.divisor : 1;
      const left = x - Math.round(m.pivot[0] / divisor),
        top = y - Math.round(m.pivot[1] / divisor);
      const width = Math.max(1, Math.round(rect[2] / divisor)),
        height = Math.max(1, Math.round(rect[3] / divisor));
      context.drawImage(images.get(m.sha256)!, ...rect, left, top, width, height);
      boxes.push({ left, top, width, height, source: m, time, frame: index, action });
    };
    for (const o of s.objects) {
      layers.push({
        depth: o.occlusion,
        paint() {
          context.drawImage(images.get(o.sha256)!, ...o.offset);
          boxes.push({
            left: o.offset[0],
            top: o.offset[1],
            width: o.size[0],
            height: o.size[1],
            source: o,
            time: v.time,
            frame: 0,
            action: "object",
          });
          if (o.door) clip(s.interaction, ...s.interaction.at, v.interaction ?? 0, "interact");
        },
      });
    }
    layers.push({
      depth: v.foot[1],
      paint() {
        clip(track(s, v), ...v.foot, v.elapsed, v.action);
      },
    });
    layers.sort((a, b) => a.depth - b.depth).forEach((layer) => layer.paint());
    if (v.action === "cast") {
      const [dx, dy] = delta[v.direction];
      const ms = (v.elapsed * duration(s.spell)) / duration(track(s, v));
      clip(s.spell, Math.round(v.foot[0] + dx * 20), Math.round(v.foot[1] - 18 + dy * 18), ms, "cast");
    }
    const next = near(s, v);
    if (next !== close) {
      close = next;
      notify(close);
    }
  }
  function cancel() {
    if (raf !== undefined) {
      cancelAnimationFrame(raf);
      raf = undefined;
      counts.loops--;
    }
    last = 0;
  }
  function frame(t: number) {
    if (!ready) return;
    if (last) advance(ready.s, v, Math.min(64, Math.max(0, t - last)));
    last = t;
    try {
      draw();
    } catch {
      paused = true;
      cancel();
      onPause(true);
      canvas.dataset.renderError = "1";
      return;
    }
    raf = requestAnimationFrame(frame);
  }
  function start() {
    if (raf === undefined && !paused && ready && !document.hidden) {
      counts.loops++;
      raf = requestAnimationFrame(frame);
    }
  }
  function act(key: Control) {
    if (!ready) return false;
    const accepted = control(ready.s, v, key);
    draw();
    return accepted;
  }
  function clear() {
    held = undefined;
    if (ready && v.action === "walk") act("stop");
  }
  function pause(value: boolean) {
    paused = value;
    cancel();
    onPause(value);
    start();
  }
  function down(e: KeyboardEvent) {
    if (!ready || e.target !== canvas || e.altKey || e.ctrlKey || e.metaKey || e.isComposing) return;
    const key = keys[e.code];
    if (!key) return;
    e.preventDefault();
    if (e.repeat) return;
    if (key.length === 1) held = e.code;
    act(key);
  }
  function up(e: KeyboardEvent) {
    if (e.code === held) clear();
  }
  function hidden() {
    clear();
    cancel();
    if (!document.hidden) start();
  }
  function blur() {
    clear();
    cancel();
  }
  function scrollToActor() {
    if (!ready) return;
    const el = canvas.parentElement!;
    if (el.clientWidth < canvas.clientWidth)
      el.scrollLeft = (v.foot[0] * canvas.clientWidth) / canvas.width - el.clientWidth / 2;
  }
  const events = new AbortController(),
    opts = { signal: events.signal };
  let registrations = 0;
  function listen(node: EventTarget, name: string, listener: EventListener) {
    node.addEventListener(name, listener, opts);
    counts.listeners++;
    registrations++;
  }
  listen(canvas, "keydown", down as EventListener);
  listen(canvas, "keyup", up as EventListener);
  listen(canvas, "blur", clear);
  listen(window, "blur", blur);
  listen(window, "focus", start);
  listen(document, "visibilitychange", hidden);
  let layoutFrame = 0;
  const resize = new ResizeObserver(() => {
    cancelAnimationFrame(layoutFrame);
    layoutFrame = requestAnimationFrame(() => {
      fit();
      scrollToActor();
    });
  });
  resize.observe(canvas.parentElement!);
  return {
    present(next: Loaded, restore?: SceneState) {
      const previous = ready;
      const compatible = previous?.s.layout === next.s.layout;
      if (compatible && previous?.s.interaction.revisionId !== next.s.interaction.revisionId) v.interaction = null;
      if (!compatible) v = restore ?? initial(next.s);
      ready = next;
      canvas.width = next.s.board.tile * next.s.board.columns;
      canvas.height = next.s.board.tile * next.s.board.rows;
      fit();
      draw();
      scrollToActor();
      previous?.release();
      last = 0;
      onPause(paused);
      start();
    },
    pause,
    act,
    clear,
    step(ms?: number) {
      if (!ready) return;
      pause(true);
      advance(ready.s, v, ms ?? pose(track(ready.s, v), v.elapsed).until);
      draw();
    },
    point(x: number, y: number) {
      const r = canvas.getBoundingClientRect();
      const sx = Math.floor(((x - r.left) * canvas.width) / r.width),
        sy = Math.floor(((y - r.top) * canvas.height) / r.height);
      return [...boxes]
        .reverse()
        .find((b) => sx >= b.left && sy >= b.top && sx < b.left + b.width && sy < b.top + b.height);
    },
    select(role: string) {
      return boxes.find((b) =>
        role === "actor"
          ? ["idle", "walk", "cast"].includes(b.action) && b.source.revisionId !== ready?.s.spell.revisionId
          : b.source.revisionId === role,
      );
    },
    state() {
      return ready
        ? {
            ...v,
            foot: [...v.foot] as [number, number],
            paused,
            setId: ready.s.setId,
            revision: track(ready.s, v).revisionId,
            frame: pose(track(ready.s, v), v.elapsed).index,
            nearby: close,
          }
        : undefined;
    },
    destroy() {
      cancel();
      events.abort();
      counts.listeners -= registrations;
      resize.disconnect();
      cancelAnimationFrame(layoutFrame);
      ready?.release();
      ready = undefined;
    },
  };
}
