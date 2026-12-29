"use client";
import { formatMessage, translator, type Locale, uiText } from "../../shared/i18n/locale";

import dynamic from "next/dynamic";
import type { Sheet } from "./animation";
import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent } from "react";
import { WorkspaceIcon as Icon } from "../../shared/ui/workspace-icon";
import { paint, png, point, tint, type Point } from "../project-workspace/agent/canvas/pixels";
import { change, newHistory, readSample, redo, same, undo } from "./history";
import "./editor.css";

const size = 32;
const bounds: [number, number, number, number] = [0, 0, size, size];
const inks = [
  ["薄荷绿", "Mint", "#58efd0"], ["金黄", "Gold", "#ffbd46"], ["珊瑚红", "Coral", "#ff7682"],
  ["紫罗兰", "Violet", "#9e85ff"], ["白色", "White", "#fff9e8"], ["墨色", "Ink", "#201c39"],
];

function decodeSample() {
  try { return readSample(); } catch { return null; }
}

type Props = { locale: Locale; onDirty: (dirty: boolean) => void };

const Animation = dynamic(() => import("./animation").then(m => m.Animation));
const Cottage = dynamic(() => import("./cottage").then(m => m.Cottage));

export type SampleMode = "sprite" | "animation" | "voxel";

export function SampleEditor({ locale, onDirty, requestLeave, initialMode }: Props & {
  initialMode: SampleMode;
  requestLeave: (action: () => void) => void;
}) {
  const [mode, setMode] = useState<SampleMode>(initialMode);
  const [frame, setFrame] = useState(0);
  const [restoreFrame, setRestoreFrame] = useState(false);
  const [sheet, setSheet] = useState<Sheet>();
  const [copy, setCopy] = useState<Uint8ClampedArray>();
  const modes = [
    ["sprite", "image", "2D 精灵", "2D sprite"],
    ["animation", "play", "动画", "Animation"],
    ["voxel", "layers", "3D 体素", "3D voxel"],
  ] as const;

  function select(next: SampleMode) {
    if (next === mode && !copy) return;
    requestLeave(() => {
      setRestoreFrame(!!copy && next === "animation");
      setCopy(undefined);
      setMode(next);
    });
  }

  return <>
    <div className="pf-sample-modes" role="group" aria-label={uiText(locale, "样例类型", "Sample type")}>
      {modes.map(([id, icon, cn, en]) => id === "animation" && copy ?
        <button key={id} type="button" className="pf-sample-return" onClick={() => select(id)}>
          <Icon name="chevron-right" />{uiText(locale, "返回动画", "Back to animation")}
        </button> :
        <button key={id} type="button" aria-pressed={mode === id} onClick={() => select(id)}>
          <Icon name={icon} />{uiText(locale, cn, en)}
        </button>)}
    </div>
    {mode === "sprite" ? <Sprite locale={locale} onDirty={onDirty} /> :
      mode === "voxel" ? <Cottage locale={locale} /> :
      copy ? <PixelCopy source={copy} locale={locale} onDirty={onDirty} frame={frame} /> :
      <Animation locale={locale} sheet={sheet} onLoad={setSheet} initialFrame={frame} restoreFrame={restoreFrame} onEdit={(index, source) => {
        setFrame(index);
        setCopy(source);
      }} />}
  </>;
}

function Sprite({ locale, onDirty }: Props) {
  const [source, setSource] = useState(decodeSample);
  if (!source) return <div className="pf-sample-message" role="alert">
    {uiText(locale, "样例文件无法打开", "Couldn’t open this sample")}
    <button type="button" onClick={() => setSource(decodeSample())}>{uiText(locale, "重试", "Retry")}</button>
  </div>;
  return <PixelCopy source={source} locale={locale} onDirty={onDirty} />;
}

function draw(canvas: HTMLCanvasElement, data: Uint8ClampedArray) {
  canvas.getContext("2d")?.putImageData(new ImageData(new Uint8ClampedArray(data), size, size), 0, 0);
}

function PixelCopy({ source, locale, onDirty, frame }: Props & {
  source: Uint8ClampedArray; frame?: number;
}) {
  const t = translator(locale);
  const name = frame === undefined ? t("灵水壶", "Watering can") : formatMessage(t("第 {0} 帧副本", "Frame {0} copy"), frame + 1);
  const [history, setHistory] = useState(() => newHistory(source));
  const [downloaded, setDownloaded] = useState<Uint8ClampedArray>();
  const [error, setError] = useState(false);
  const [drawing, setDrawing] = useState(false);
  const [ink, setInk] = useState(1);
  const [cursor, setCursor] = useState<Point>([15, 15]);
  const canvas = useRef<HTMLCanvasElement>(null);
  const stroke = useRef<{ id: number; from: Point; buffer: Uint8ClampedArray } | null>(null);
  const current = history.present;
  const original = same(current, source);
  const saved = downloaded && same(current, downloaded);
  const dirty = drawing || (!original && !saved);

  useLayoutEffect(() => {
    stroke.current = null;
    draw(canvas.current!, current);
    setError(false);
  }, [current]);
  useLayoutEffect(() => {
    if (frame !== undefined) canvas.current?.focus();
  }, [frame]);
  useEffect(() => {
    const dialog = canvas.current?.closest<HTMLElement>('[role="dialog"]');
    function shortcut(e: KeyboardEvent) {
      if (e.isComposing || !(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== "z") return;
      e.preventDefault();
      if (!stroke.current) setHistory(e.shiftKey ? redo : undo);
    }
    dialog?.addEventListener("keydown", shortcut);
    return () => dialog?.removeEventListener("keydown", shortcut);
  }, []);
  useLayoutEffect(() => onDirty(dirty), [onDirty, dirty]);
  useEffect(() => {
    if (!dirty) return;
    function warn(e: BeforeUnloadEvent) { e.preventDefault(); e.returnValue = true; }
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  function dab(buffer: Uint8ClampedArray, from: Point, to: Point) {
    const color = inks[ink]?.[2];
    const rgb = color ? parseInt(color.slice(1), 16) : 0;
    paint(buffer, size, bounds, from, to, [rgb >> 16, (rgb >> 8) & 255, rgb & 255, color ? 255 : 0]);
  }
  function locate(e: PointerEvent<HTMLCanvasElement>) {
    return point(e.clientX, e.clientY, e.currentTarget.getBoundingClientRect(), size, size);
  }
  function move(e: PointerEvent<HTMLCanvasElement>) {
    const line = stroke.current;
    if (line?.id !== e.pointerId) return;
    const to = locate(e);
    dab(line.buffer, line.from, to);
    line.from = to;
    draw(e.currentTarget, line.buffer);
  }
  function cancel(e: PointerEvent<HTMLCanvasElement>) {
    if (stroke.current?.id !== e.pointerId) return;
    stroke.current = null;
    setDrawing(false);
    draw(e.currentTarget, current);
  }
  function download() {
    try {
      const a = document.createElement("a");
      a.href = "data:image/png;base64," + png(current, size, size);
      a.download = frame === undefined ? "pixelforge-sample.png" : `idle-frame-${frame + 1}-copy.png`;
      a.click();
      setDownloaded(current);
      setError(false);
    } catch { setError(true); }
  }

  const undoLabel = t("撤销", "Undo");
  const redoLabel = t("重做", "Redo");
  const erase = t("橡皮擦", "Eraser");
  const tip = t("在图上绘制。方向键移动，空格落笔。", "Draw on the image. Arrow keys move, Space paints.");
  return <div className="pf-sample-editor">
    <div className="pf-sample-stage">
      <div className="pf-sample-bitmap">
        <canvas ref={canvas} width={size} height={size} tabIndex={0} title={tip} aria-label={name + ". " + tip}
          onPointerDown={e => {
            if (e.button !== 0 || !e.isPrimary || stroke.current) return;
            e.currentTarget.setPointerCapture(e.pointerId);
            setDrawing(true);
            stroke.current = { id: e.pointerId, from: locate(e), buffer: current.slice() };
            move(e);
          }}
          onPointerMove={move} onPointerCancel={cancel} onLostPointerCapture={cancel}
          onPointerUp={e => {
            const line = stroke.current;
            if (line?.id !== e.pointerId) return;
            move(e);
            stroke.current = null;
            setDrawing(false);
            setHistory(h => change(h, line.buffer));
          }}
          onKeyDown={e => {
            if (stroke.current) return;
            const [x, y] = cursor;
            const clamp = (p: number) => Math.max(0, Math.min(size - 1, p));
            if (e.key === " " || e.key === "Enter") {
              const next = current.slice();
              dab(next, cursor, cursor);
              setHistory(change(history, next));
            } else if (e.key === "ArrowLeft") setCursor([clamp(x - 1), y]);
            else if (e.key === "ArrowRight") setCursor([clamp(x + 1), y]);
            else if (e.key === "ArrowUp") setCursor([x, clamp(y - 1)]);
            else if (e.key === "ArrowDown") setCursor([x, clamp(y + 1)]);
            else return;
            e.preventDefault();
          }} />
        <span aria-hidden style={{ left: cursor[0] * 100 / size + "%", top: cursor[1] * 100 / size + "%" }} />
      </div>
    </div>
    <fieldset className="pf-sample-controls" disabled={drawing} aria-label={t("编辑样例", "Edit sample")}>
      <div className="pf-sample-row">
        <div><h3>{name}</h3><small>32 × 32 px · PNG</small></div>
        <div className="pf-sample-tools">
          <button type="button" disabled={!history.past.length} title={undoLabel} aria-label={undoLabel} onClick={() => setHistory(undo)}><Icon name="undo"/></button>
          <button type="button" disabled={!history.future.length} title={redoLabel} aria-label={redoLabel} onClick={() => setHistory(redo)}><Icon name="redo"/></button>
        </div>
      </div>
      <div>
        <h4>{t("一键改色", "Quick tint")}</h4>
        <div className="pf-sample-tints">
          {[t("暖橙", "Amber"), t("冰蓝", "Ice blue")].map((name, i) =>
            <button key={name} type="button" onClick={() => setHistory(h => change(h, tint(h.present, size, bounds, i + 1)))}>
              <span aria-hidden />{name}
            </button>)}
        </div>
      </div>
      <div>
        <h4>{t("像素笔", "Pencil")}<small>1 px</small></h4>
        <div className="pf-sample-inks">
          {inks.map(([cn, en, color], i) => <button key={color} type="button" aria-label={t(cn,en)} title={t(cn,en)}
            aria-pressed={ink === i} onClick={() => setInk(i)}><span style={{background: color}} /></button>)}
          <button type="button" title={erase} aria-label={erase} aria-pressed={ink === -1} onClick={() => setInk(-1)}><Icon name="eraser" /></button>
        </div>
      </div>
      <div>
        <div className="pf-sample-row">
          <button type="button" disabled={original} onClick={() => setHistory(h => change(h,source.slice()))}>{t("恢复原图", "Reset")}</button>
          <button type="button" className="pf-sample-primary" onClick={download}><Icon name="download" />{t("下载 PNG", "Download PNG")}</button>
        </div>
        <small role="status">{error ? t("无法下载，请重试", "Download failed. Try again.") :
          saved ? t("已请求下载原尺寸 PNG", "PNG download requested") :
          frame !== undefined ? t("仅下载这一帧，原动画保持不变", "Single frame only. Animation unchanged.") :
          t("保留原尺寸和透明背景", "Original size with transparency")}</small>
      </div>
    </fieldset>
  </div>;
}
