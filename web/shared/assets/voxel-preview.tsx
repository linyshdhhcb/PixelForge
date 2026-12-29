"use client";

import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { requestApi } from "../api-client";
import { StudioIcon } from "../ui/studio-icon";
import "./voxel-preview.css";

type Props = { projectId: string; glbId: string; atlasId: string; size: number; locale: "zh-CN" | "en" };
type Scene = Awaited<ReturnType<typeof import("./voxel-scene").openScene>>;
const copy = {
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
};

async function readModel(url: string, signal: AbortSignal) {
  const response = await requestApi(url, { signal, redirect: "error", mode: "same-origin" });
  const limit = 2560 * 1024; // VOXEL_FILES.glb.maxBytes
  if (!response.ok || !response.body || response.headers.get("content-type")?.split(";")[0] !== "model/gltf-binary" ||
      Number(response.headers.get("content-length")) > limit) throw new Error("GLB response");
  const reader = response.body.getReader();
  const bytes = new Uint8Array(limit);
  let offset = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (offset + value.length > limit) throw new Error("GLB size");
      bytes.set(value, offset);
      offset += value.length;
    }
    return bytes.buffer.slice(0, offset);
  } finally {
    reader.releaseLock();
  }
}

export function VoxelPreview(props: Props) {
  // A different revision must never retain the previous canvas or atlas state.
  return <Preview key={[props.projectId, props.glbId, props.atlasId].join("/")} {...props} />;
}

function Preview({ projectId, glbId, atlasId, size, locale }: Props) {
  const t = copy[locale];
  const base = `/api/v1/projects/${encodeURIComponent(projectId)}/media/`;
  const url = base + encodeURIComponent(glbId) + "/download?format=glb";
  const [mode, setMode] = useState<"atlas" | "loading" | "model">("atlas");
  const [notice, setNotice] = useState<"webgl" | "failed">();
  const [atlasError, setAtlasError] = useState(false);
  const [index, setIndex] = useState(1);
  const [background, setBackground] = useState(0);
  const canvas = useRef<HTMLCanvasElement>(null);
  const scene = useRef<Scene | null>(null);
  const swipe = useRef<{ id: number; x: number } | null>(null);
  const requested = mode !== "atlas";
  const nextBackground = (background + 1) % 3;
  const direction = t.directions[index] + " · " + index * 45 + "°";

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
    element.addEventListener("webglcontextlost", lost);
    async function load(target: HTMLCanvasElement) {
      context = target.getContext("webgl2", { alpha: true, antialias: false });
      if (!context) return fallback("webgl");
      const [{ openScene }, data] = await Promise.all([import("./voxel-scene"), readModel(url, signal)]);
      const opened = await openScene(target, context, data, signal);
      if (signal.aborted) return opened.dispose();
      scene.current = opened;
      if(index!==1)opened.step(index-1);
      setMode("model");
    }
    void load(element).catch(() => fallback("failed"));
    return () => {
      controller.abort();
      element.removeEventListener("webglcontextlost", lost);
      scene.current?.dispose();
      scene.current = null;
      context?.getExtension("WEBGL_lose_context")?.loseContext();
    };
  }, [requested, url]);

  function step(by: number) {
    if (mode === "model") scene.current?.step(by);
    else if (mode === "atlas") setIndex(i => (8 + i + by) % 8);
  }
  function reset() {
    setIndex(1);
    scene.current?.reset();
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
        <button type="button" aria-pressed={!requested} onClick={() => { if(scene.current)setIndex(scene.current.orientation()); setNotice(undefined); setMode("atlas"); }}>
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
        <img src={base + encodeURIComponent(atlasId)} width={size * 8} height={size} alt={direction} draggable={false}
          style={{ left: `-${index * 100}%` }} onError={() => setAtlasError(true)} />
      </div>}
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
