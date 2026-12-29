import { pixels, type BufferRGBA } from "../project-workspace/agent/canvas/pixels";

// demos/yimu-xiantian/assets/I003.png. Keep the original bytes in the lazy editor chunk.
export const SAMPLE_PNG = "iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAYAAABzenr0AAABaElEQVR4nO2XsQ3CMBBFMwIMAQWiQmKTlBRIVCzAEsxBl5KSTUCCJaiNLuKin9P5zg4OBSLSV0Ac/s/f0cWuqv9V4Jos1yGmUQNGo8P9rGo0CM+YNTsdy6ehmZORpel2kw5Rr+ZmIQ1Eg2qzlCLjLAgyD9c60F0DkbP3BmYIVLI5fbZmzzOzZqUBqPWa+aPZ91LQzFNidVOImccAUFRrif8nIXrQCIDmFkBb+7y0shoRj2sCIIQ0x2bCAFyL5jJiNGIIF4CF5tjREKDZLbqYLQD6nWpdAAnCUWsQXNNBvJeilXgG2Fwug/ngygYiOx7dMTEy0YQ1bMpjuw0JIWQK+B1NNGGzYuNsgNhS3MLdfBfI5LIAPAgG8V5CEgCXIhtAdsFcZQPEIEoAJJkjQAmIQQClIJKakAVgQaTsigabexCxfWCx2ccgUlOQ5h9vTr3l0IyLmccgPI12SEnZC4x+OkKQrx7Lql+5Xvyzhru6ZPUQAAAAAElFTkSuQmCC";
const limit = 32;

export function readSample(bytes?: Uint8Array): BufferRGBA {
  const data = bytes ?? Uint8Array.from(atob(SAMPLE_PNG), ch => ch.charCodeAt(0));
  // Check IHDR dimensions before the decoder allocates its image buffer.
  if (data.length < 33 || data.length > 8192) throw Error("unsupported_png");
  const header = new DataView(data.buffer, data.byteOffset, 24);
  if (header.getUint32(16) !== 32 || header.getUint32(20) !== 32) throw Error("unsupported_png");
  return pixels(data, 32, 32);
}

export type History = { past: BufferRGBA[]; present: BufferRGBA; future: BufferRGBA[] };

export function same(a: BufferRGBA, b: BufferRGBA): boolean {
  return a.length === b.length && a.every((value, index) => value === b[index]);
}

export function newHistory(source: BufferRGBA): History {
  return { past: [], present: source.slice(), future: [] };
}

export function change(history: History, next: BufferRGBA): History {
  if (next.length !== history.present.length) throw Error("invalid_rgba");
  if (same(history.present, next)) return history;
  return { past: [...history.past, history.present].slice(-limit), present: next.slice(), future: [] };
}

export function undo(history: History): History {
  const { past, present, future } = history;
  const previous = past.at(-1);
  if (!previous) return history;
  return { past: past.slice(0, -1), present: previous, future: [...future, present] };
}

export function redo(history: History): History {
  const { past, present, future } = history;
  const next = future.at(-1);
  if (!next) return history;
  return { past: [...past, present], present: next, future: future.slice(0, -1) };
}
