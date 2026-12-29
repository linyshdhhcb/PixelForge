import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { ReferencePreview, ReferenceResult } from "../../../../../src/contracts/reference-derivation";
import { requestApi } from "../../../../shared/api-client";
import { media, useProjectWorkspace } from "../../project-shell";

// Only a checked, same-project primary file may be shown or adopted.
export async function readReferenceImage(projectId: string, file: ReferencePreview | ReferenceResult, signal: AbortSignal) {
  if (file.projectId !== projectId || !file.fileId) throw Error("reference_project");
  const response = await requestApi(media(projectId, file.fileId), { signal, mode: "same-origin", redirect: "error" });
  if (!response.ok || response.headers.get("content-type")?.split(";")[0] !== "image/png" ||
    Number(response.headers.get("content-length")) > 4194304) throw Error("reference_file");
  const data = await response.arrayBuffer();
  if (data.byteLength < 33 || data.byteLength > 4194304) throw Error("reference_size");
  const header = new DataView(data);
  const width = "mode" in file ? (file.mode === "idle" ? 256 : 64) : file.width;
  const height = "mode" in file ? 64 : file.height;
  if (width < 2 || width > 1024 || height < 2 || height > 1024 ||
    header.getUint32(16) !== width || header.getUint32(20) !== height) throw Error("reference_size");
  const hash = await crypto.subtle.digest("SHA-256", data);
  if (Array.from(new Uint8Array(hash), v => v.toString(16).padStart(2, "0")).join("") !== file.sha256) {
    throw Error("reference_digest");
  }
  signal.throwIfAborted();
  const image = new Image();
  const url = URL.createObjectURL(new Blob([data], { type: "image/png" }));
  try {
    image.src = url;
    await image.decode();
    signal.throwIfAborted();
    if (image.naturalWidth !== width || image.naturalHeight !== height) throw Error("reference_size");
    return image;
  } finally {
    URL.revokeObjectURL(url);
  }
}

export type HeadGuide = { top: number; max: number; value: number; busy: boolean; change: (height: number) => void };

function ChinLine({ guide }: { guide: HeadGuide }) {
  const { t } = useProjectWorkspace();
  const { value, top, busy, max } = guide;
  function move(next: number) {
    if (!busy) guide.change(Math.max(2, Math.min(max, next)));
  }
  return <div className="ws-chin-guide" role="slider" aria-orientation="vertical"
    aria-label={t("下巴位置", "Chin position")} aria-valuemin={2} aria-valuemax={max}
    aria-valuenow={value} aria-valuetext={value + " px"} aria-disabled={busy} tabIndex={busy ? -1 : 0}
    onKeyDown={event => {
      const keys: Record<string, number> = {
        ArrowDown: value + 1, ArrowRight: value + 1, ArrowUp: value - 1, ArrowLeft: value - 1, Home: 2, End: max,
      };
      if (!Object.hasOwn(keys, event.key)) return;
      event.preventDefault();
      move(keys[event.key]!);
    }}
    onClick={event => {
      // The guide covers only the rendered 64px image, including when zoomed and scrolled.
      const rect = event.currentTarget.getBoundingClientRect();
      move(Math.round((event.clientY - rect.top) * 64 / rect.height) - top);
    }}>
    <span aria-hidden="true" style={{ top: ((top + value) / 64 * 100) + "%" }} />
  </div>;
}

export function ReferenceImage({ image, title, durations, guide }: {
  guide?: HeadGuide;
  image: HTMLImageElement;
  title: string;
  durations?: number[];
}) {
  const { t } = useProjectWorkspace();
  const canvas = useRef<HTMLCanvasElement>(null);
  const [zoom, enlarge] = useState(false);
  const [index, show] = useState(0);
  const [playing, play] = useState(false);
  const w = durations ? 64 : image.naturalWidth;
  const h = image.naturalHeight;
  useLayoutEffect(() => {
    const ctx = canvas.current!.getContext("2d")!;
    ctx.clearRect(0, 0, w, h);
    ctx.drawImage(image, index * w, 0, w, h, 0, 0, w, h);
  }, [image, index, w, h]);
  useEffect(() => {
    if (!durations || !playing) return;
    const timer = window.setTimeout(() => show(i => (i + 1) % durations.length), durations[index]);
    const hide = () => { if (document.hidden) play(false); };
    document.addEventListener("visibilitychange", hide);
    return () => { window.clearTimeout(timer); document.removeEventListener("visibilitychange", hide); };
  }, [playing, index, durations]);
  return <>
    <div className="ws-reference-canvas" data-zoom={zoom}>
      <div className="ws-reference-bitmap">
        <canvas width={w} height={h} ref={canvas} role="img" aria-label={title} data-frame={index} />
        {guide && <ChinLine guide={guide} />}
      </div>
    </div>
    {guide && <p className="ws-chin-hint">{t("点下巴或头盔下沿，按 ↑ ↓ 微调。", "Click the chin or helmet edge. Use ↑ ↓ to adjust the guide.")}</p>}
    <div className="ws-reference-controls">
      <button type="button" aria-pressed={zoom} onClick={() => enlarge(!zoom)}>
        {zoom ? t("缩小", "Zoom out") : t("放大", "Zoom in")}
      </button>
      {durations && <>
        <button type="button" onClick={() => play(!playing)}>{playing ? t("暂停", "Pause") : t("播放", "Play")}</button>
        <select aria-label={t("定格帧", "Still frame")} value={index}
          onChange={e => { play(false); show(Number(e.target.value)); }}>
          {durations.map((ms, i) => <option value={i} key={i}>{i + 1} / {durations.length} · {ms} ms</option>)}
        </select>
      </>}
    </div>
  </>;
}
