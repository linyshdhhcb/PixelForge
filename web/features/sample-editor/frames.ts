import { rasterIR } from "../../../src/contracts/asset-ir";
import { compileMotion, sampleMotion } from "../../../src/domain/production/motion-set";
import { pixels } from "../project-workspace/agent/canvas/pixels";

// Source strip from demos/yimu-xiantian/assets/source/motion/idle.png.
const digest = "48460c85df09148ad25677bcd887bd9ab4d3236c60fb070c0a26c33b1a35fbc7";
const byteCount = 693;
export const frameMs = 330;
export const idleFrames = Array.from({ length: 4 }, (_, i) => ({
  name: "idle" + i, rect: [i * 32, 0, 32, 32] as [number, number, number, number], durationMs: frameMs,
}));

export function idleClip(frames = idleFrames) {
  const raster = rasterIR({
    width: 128, height: 32, pivot: [16, 30], preview: { kind: "animation", frames },
  }, digest);
  const clip = compileMotion([{ action: "idle", direction: "S", raster }]).clips[0]!;
  if (clip.frames.length !== 4 || clip.frames.some((f, i) =>
    f.x !== i * 32 || f.y !== 0 || f.w !== 32 || f.h !== 32 || f.end !== (i + 1) * frameMs)) {
    throw Error("invalid_idle_strip");
  }
  return clip;
}

const clip = idleClip();

export function frameAt(elapsed: number) {
  const frame = sampleMotion(clip, elapsed);
  return { index: clip.frames.indexOf(frame), remaining: frame.end - (elapsed % clip.duration) };
}

export async function decodeIdle(bytes: Uint8Array) {
  if (bytes.length !== byteCount) throw Error("idle_size");
  const hash = await crypto.subtle.digest("SHA-256", new Uint8Array(bytes));
  const hex = Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, "0")).join("");
  if (hex !== digest) throw Error("idle_digest");
  const source = pixels(bytes, 128, 32);
  const frames = clip.frames.map(({ x, y, w, h }) => {
    const data = new Uint8ClampedArray(w * h * 4);
    for (let row = 0; row < h; row++) {
      const start = 4 * ((row + y) * 128 + x);
      data.set(source.subarray(start, start + w * 4), row * w * 4);
    }
    return data;
  });
  return { frames, original: btoa(String.fromCharCode(...bytes)) };
}

export async function loadIdle(signal: AbortSignal, retry: boolean) {
  const response = await fetch("/samples/idle.png", {
    signal, mode: "same-origin", redirect: "error", cache: retry ? "reload" : "default",
  });
  if (!response.ok || !response.body || response.headers.get("content-type")?.split(";")[0] !== "image/png") {
    throw Error("idle_response");
  }
  const reader = response.body.getReader();
  const bytes = new Uint8Array(byteCount);
  let offset = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (offset + value.length > bytes.length) throw Error("idle_size");
      bytes.set(value, offset);
      offset += value.length;
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
  signal.throwIfAborted();
  return decodeIdle(bytes.subarray(0, offset));
}
