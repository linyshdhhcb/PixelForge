"use client";
import { defineCopy, type Locale, uiText } from "../i18n/locale";

import { useEffect, useEffectEvent, useRef, useState, type KeyboardEvent } from "react";
import { requestApi } from "../api-client";
import { StudioIcon } from "../ui/studio-icon";
import "./voxel-preview.css";

type Props = { projectId: string; glbId: string; atlasId: string; size: number; locale: Locale };
type Scene = Awaited<ReturnType<typeof import("./voxel-scene").openScene>>;
const copy = defineCopy({
  "zh-CN": {
    preview: "体素预览", atlas: "八向图", model: "3D 模型", reset: "重置视角",
    previous: "上一个方向", next: "下一个方向", background: ["棋盘格背景", "浅色背景", "深色背景"],
    directions: ["正面", "右前方", "右侧", "右后方", "背面", "左后方", "左侧", "左前方"],
    loading: "正在加载 3D 模型…", hint: "拖动旋转，滚轮或双指缩放", atlasError: "八向图加载失败",
    webgl: "设备不支持 WebGL 2，已切回八向图。", failed: "3D 预览不可用，已切回八向图。",
  },
  en: {
    preview: "Voxel preview", atlas: "8 views", model: "3D model", reset: "Reset view",
    previous: "Previous view", next: "Next view", background: ["Checkerboard background", "Light background", "Dark background"],
    directions: ["Front", "Front right", "Right", "Back right", "Back", "Back left", "Left", "Front left"],
    loading: "Loading 3D model…", hint: "Drag to rotate, pinch or scroll to zoom", atlasError: "Couldn’t load the 8 views.",
    webgl: "WebGL 2 is unavailable. Showing 8 views.", failed: "Couldn’t open the 3D model. Showing 8 views.",
  },
});

type Candidate = `/api/v1/projects/${string}/assets/${string}/reference-voxel/${string}`;
type Model = "cottage" | `/api/v1/projects/${string}/media/${string}/download?format=glb` | `${Candidate}/glb`;
type ViewProps = Pick<Props, "size" | "locale"> & {
  atlas: string; model: Model; glbHash?: string; onAtlasReady?: (path?: string) => void;
};

async function readPreviewFile(model: Model | `${Candidate}/atlas`, signal: AbortSignal, hash?: string) {
  const options = { signal, redirect: "error", mode: "same-origin" } as const;
  // The sample is the single model.glb from docs/media/voxel/cottage.zip.
  const response = model === "cottage"
    ? await fetch("/samples/cottage.glb", { ...options, credentials: "omit",
        integrity: "sha256-MlvPQqVxEIDVlKGMm/JJE3tuuxJnRsfDKB63Z15kOJs=" })
    : await requestApi(model, options);
  const atlas = model.endsWith("/atlas");
  const limit = model === "cottage" ? 289356 : (atlas ? 576 : 2560) * 1024;
  if (!response.ok || !response.body || response.headers.get("content-type")?.split(";")[0] !== (atlas ? "image/png" : "model/gltf-binary") ||
      Number(response.headers.get("content-length")) > limit) throw new Error("Preview response");
  const reader = response.body.getReader();
  const bytes = new Uint8Array(limit);
  let offset = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (offset + value.length > limit) throw new Error("Preview size");
      bytes.set(value, offset);
      offset += value.length;
    }
    if (model === "cottage" && offset !== limit) throw new Error("Cottage GLB size");
    const data = offset === limit ? bytes.buffer : bytes.buffer.slice(0, offset);
    if (hash !== undefined) {
      const digest = await crypto.subtle.digest("SHA-256", data);
      if (Array.from(new Uint8Array(digest), v => v.toString(16).padStart(2, "0")).join("") !== hash) throw Error("Preview digest");
    }
    return data;
  } finally {
    reader.releaseLock();
  }
}

export function VoxelPreview({ projectId, glbId, atlasId, size, locale }: Props) {
  const base = `/api/v1/projects/${encodeURIComponent(projectId)}/media/` as const;
  // A different revision must never retain the previous canvas or atlas state.
  return <Preview key={[projectId, glbId, atlasId].join("/")} size={size} locale={locale}
    atlas={base + encodeURIComponent(atlasId)} model={`${base}${encodeURIComponent(glbId)}/download?format=glb`} />;
}

export function CottagePreview({ locale, onAtlasReady }: Pick<ViewProps, "locale" | "onAtlasReady">) {
  return <Preview size={128} locale={locale} atlas="/samples/cottage.png" model="cottage" onAtlasReady={onAtlasReady} />;
}

// Candidates may be viewed only through the source-bound preview endpoints, never through approved downloads.
export function ReferenceVoxelPreview({ projectId, assetId, resultId, size, locale, atlasHash, glbHash, onAtlasReady }:
  Pick<Props, "projectId" | "size" | "locale"> & {
    assetId: string; resultId: string; atlasHash: string; glbHash: string; onAtlasReady: (path?: string) => void;
  }) {
  const path = `/api/v1/projects/${encodeURIComponent(projectId)}/assets/${encodeURIComponent(assetId)}/reference-voxel/${encodeURIComponent(resultId)}` as const;
  const [atlas, setAtlas] = useState<string>();
  const [failed, fail] = useState(false);
  const [attempt, retry] = useState(0);
  useEffect(() => {
    const controller = new AbortController(), { signal } = controller;
    let url: string | undefined;
    readPreviewFile(`${path}/atlas`, signal, atlasHash).then(bytes => {
      if (signal.aborted) return;
      const header = new DataView(bytes);
      if (header.getUint32(16) !== size * 8 || header.getUint32(20) !== size) throw Error("Atlas dimensions");
      url = URL.createObjectURL(new Blob([bytes], { type: "image/png" }));
      setAtlas(url);
    }).catch(() => { if (!signal.aborted) fail(true); });
    return () => { controller.abort(); if (url) URL.revokeObjectURL(url); };
  }, [path, size, atlasHash, attempt]);
  if (failed) return <p role="alert">{copy[locale].atlasError} <button type="button" onClick={() => {
    fail(false); retry(n => n + 1);
  }}>{uiText(locale, "重试八向图", "Retry 8 views")}</button></p>;
  if (!atlas) return <p role="status">{uiText(locale, "正在核对八向图…", "Checking all eight views…")}</p>;
  return <Preview atlas={atlas} model={`${path}/glb`} glbHash={glbHash} size={size} locale={locale} onAtlasReady={onAtlasReady} />;
}

function Preview({ atlas, model, size, locale, glbHash, onAtlasReady }: ViewProps) {
  const t = copy[locale];
  const [mode, setMode] = useState<"atlas" | "loading" | "model">("atlas");
  const [notice, setNotice] = useState<"webgl" | "failed">();
  const [atlasError, setAtlasError] = useState(false);
  const [retry, setRetry] = useState(0);
  // A valid PNG with incorrect dimensions can stay in the browser's image cache.
  const atlasPath = retry ? atlas + "?retry=" + retry : atlas;
  const start = glbHash ? 0 : 1;
  const [index, setIndex] = useState(start);
  const [background, setBackground] = useState(0);
  const canvas = useRef<HTMLCanvasElement>(null);
  const scene = useRef<Scene | null>(null);
  const swipe = useRef<{ id: number; x: number } | null>(null);
  const requested = mode !== "atlas";
  const nextBackground = (background + 1) % 3;
  const direction = t.directions[index] + " · " + index * 45 + "°";
  const alignView = useEffectEvent((opened: Scene) => {
    // Reset is available even while the model is loading.
    if (index !== 1) opened.step(index - 1);
  });

  function showAtlas() {
    if (scene.current) setIndex(scene.current.orientation());
    setNotice(undefined);
    setMode("atlas");
  }

  useEffect(() => {
    const element = canvas.current;
    if (!requested || !element) return;
    const controller = new AbortController();
    const { signal } = controller;
    let context: WebGL2RenderingContext | null = null;
    function fallback(reason: "webgl" | "failed") {
      if (signal.aborted) return;
      controller.abort();
      setNotice(reason);
      setMode("atlas");
    }
    const lost = () => fallback("failed");
    const hide = () => { if (document.hidden) showAtlas(); };
    element.addEventListener("webglcontextlost", lost);
    if (model === "cottage" || glbHash) document.addEventListener("visibilitychange", hide);
    async function load(target: HTMLCanvasElement) {
      context = target.getContext("webgl2", { alpha: true, antialias: false });
      if (!context) return fallback("webgl");
      const [{ openScene }, data] = await Promise.all([import("./voxel-scene"), readPreviewFile(model, signal, glbHash)]);
      const opened = await openScene(target, context, data, signal);
      if (signal.aborted) return opened.dispose();
      scene.current = opened;
      alignView(opened);
      setMode("model");
    }
    void load(element).catch(() => fallback("failed"));
    return () => {
      controller.abort();
      element.removeEventListener("webglcontextlost", lost);
      if (model === "cottage" || glbHash) document.removeEventListener("visibilitychange", hide);
      scene.current?.dispose();
      scene.current = null;
      context?.getExtension("WEBGL_lose_context")?.loseContext();
    };
  }, [requested, model, glbHash]);

  function step(by: number) {
    if (mode === "model") scene.current?.step(by);
    else if (mode === "atlas") setIndex(i => (8 + i + by) % 8);
  }
  function reset() {
    setIndex(start);
    scene.current?.reset();
    if (start === 0) scene.current?.step(-1);
  }
  function navigate(event: KeyboardEvent) {
    if (event.altKey || event.metaKey || event.ctrlKey) return;
    if (event.key === "ArrowLeft" || event.key === "ArrowRight") step(event.key === "ArrowLeft" ? -1 : 1);
    else if (event.key === "Home") reset();
    else if (mode === "model" && ["+", "=", "-"].includes(event.key)) scene.current?.zoom(event.key === "-" ? 0.8 : 1.25);
    else return;
    event.preventDefault();
    event.stopPropagation();
  }

  return <div className="pf-voxel-preview" data-mode={mode} role="group" aria-label={t.preview} onKeyDown={navigate}>
    <div className="pf-voxel-bar">
      <div className="pf-voxel-modes">
        <button type="button" aria-pressed={!requested} onClick={showAtlas}>
          <StudioIcon name="grid" />{t.atlas}
        </button>
        <button type="button" aria-pressed={requested} onClick={() => {
          if (!requested) { setNotice(undefined); setMode("loading"); }
        }}><StudioIcon name="package" />{t.model}</button>
      </div>
      <button type="button" title={t.background[nextBackground]} aria-label={t.background[nextBackground]}
        onClick={() => setBackground(nextBackground)}><span className="pf-voxel-swatch" data-bg={nextBackground} /></button>
      <button type="button" title={t.reset} aria-label={t.reset} onClick={reset}><StudioIcon name="refresh" /></button>
    </div>
    <div className="pf-voxel-stage" data-bg={background} aria-busy={mode === "loading"}>
      {!atlasError && <div className="pf-voxel-frame"
        onPointerDown={event => {
          if (!event.isPrimary || event.button !== 0) return;
          event.currentTarget.setPointerCapture(event.pointerId);
          swipe.current = { id: event.pointerId, x: event.clientX };
        }}
        onPointerCancel={() => { swipe.current = null; }}
        onPointerUp={event => {
          if (swipe.current?.id !== event.pointerId) return;
          const dx = swipe.current.x - event.clientX;
          if (Math.abs(dx) > 18) step(Math.sign(dx));
          swipe.current = null;
        }}>
        <img src={atlasPath} width={size * 8} height={size} alt={direction} draggable={false}
          style={{ left: `-${index * 100}%` }}
          onLoad={({ currentTarget: image }) => {
            if (!onAtlasReady) return;
            const valid = image.naturalWidth === size * 8 && image.naturalHeight === size;
            setAtlasError(!valid);
            onAtlasReady?.(valid ? atlasPath : undefined);
          }}
          onError={() => { setAtlasError(true); onAtlasReady?.(); }} />
      </div>}
      {model === "cottage" && atlasError && !requested &&
        <button type="button" onClick={() => { setRetry(n => n + 1); setAtlasError(false); }}>{uiText(locale, "重试八向图", "Retry 8 views")}</button>}
      {requested && <canvas ref={canvas} width="256" height="256" tabIndex={mode === "model" ? 0 : -1}
        role="img" aria-label={t.model} aria-keyshortcuts="ArrowLeft ArrowRight Home + -" />}
    </div>
    <div className="pf-voxel-nav">
      <button type="button" disabled={mode === "loading"} aria-label={t.previous} title={t.previous}
        onClick={() => step(-1)}><StudioIcon name="chevron-right" /></button>
      <span aria-live="polite">{mode === "model" ? t.hint : mode === "loading" ? t.loading : atlasError ? t.atlasError : direction}</span>
      <button type="button" disabled={mode === "loading"} aria-label={t.next} title={t.next}
        onClick={() => step(1)}><StudioIcon name="chevron-right" /></button>
    </div>
    {notice && <p role="status">{t[notice]}</p>}
  </div>;
}
