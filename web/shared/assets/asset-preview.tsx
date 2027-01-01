import {stageName} from "../../../src/contracts/pixel-project";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import type { AssetPreview as AssetPreviewData } from "../../../src/contracts/asset-plan";
import type { copy } from "../copy/prop-copy";
import type { StudioCopy } from "../copy/studio-copy";
import { StudioIcon } from "../ui/studio-icon";

type Props = {
  image: { title: string; width: number; height: number };
  src: string;
  preview?: AssetPreviewData;
  t: (typeof copy)[keyof typeof copy];
  studio?: StudioCopy;
  autoPlay?: boolean | "all";
  sceneLabel?: string;
  actions?: ReactNode;
  stagePicker?: boolean;
  reviewControls?: boolean;
  scrub?: boolean;
  maxPreviewSize?: number;
  positionCache?: Map<string,number>;
  onImageError?: () => void;
};

export function AssetPreview({ image, src, preview, t, studio, sceneLabel, actions, autoPlay = false, stagePicker = true, reviewControls = false, scrub = false,
    maxPreviewSize = 300, positionCache, onImageError }: Props) {
  const [index, setIndex] = useState(()=>positionCache?.get(src)??0);
  useEffect(()=>{positionCache?.set(src,index)},[src,index,positionCache]);
  const [playing, setPlaying] = useState(() => autoPlay && !positionCache?.has(src) && preview?.kind === "animation" &&
    (preview.playback === "once" || autoPlay === "all") && preview.frames.length > 1 &&
    typeof window !== "undefined" && !window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  const [tiled, setTiled] = useState(false);
  const phaseId = useId();
  const viewport = useRef<HTMLDivElement>(null);
  const [previewSize, setPreviewSize] = useState(192);
  const [zoom, setZoom] = useState("fit");
  const [background, setBackground] = useState<"checker" | "light" | "dark" | "scene">(sceneLabel ? "scene" : "checker");
  const [speed, setSpeed] = useState(1);
  const [repeat, setRepeat] = useState<boolean>();
  const looping = repeat ?? (preview?.playback !== "once");
  const strip = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!studio || !viewport.current) return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setPreviewSize(Math.min(maxPreviewSize, Math.max(80, entry.contentRect.width - 20)));
    });
    observer.observe(viewport.current);
    return () => observer.disconnect();
  }, [studio, maxPreviewSize]);
  const frame = preview?.frames[index];
  const animationLength = preview?.kind === "animation" ? preview.frames.length : 0;
  const [hidden,setHidden]=useState(false);
  useEffect(()=>{
    const update=()=>setHidden(document.hidden);
    update();
    document.addEventListener("visibilitychange",update);
    return ()=>document.removeEventListener("visibilitychange",update);
  },[]);
  const duration = frame?.durationMs ?? 100;
  const last = index === (preview?.frames.length ?? 0) - 1;
  const total = preview?.frames.reduce((ms, item) => ms + (item.durationMs ?? 100), 0);
  const currentStage = preview?.stages?.findLast(stage => index >= stage.firstFrame);
  const stageCount = preview?.stages?.length ?? 0;
  const chooseStage = stagePicker && stageCount > 1;
  const overlaySteps = reviewControls && preview?.kind === "animation" && preview.frames.length > 1;

  function seek(frameIndex: number) {
    setPlaying(false);
    setIndex(frameIndex);
  }

  useEffect(() => {
    if (hidden || !playing || animationLength < 2 || index >= animationLength) return;
    const next = window.setTimeout(() => {
      if (last && !looping) setPlaying(false);
      else setIndex(current => (current + 1) % animationLength);
    }, duration / speed);
    return () => window.clearTimeout(next);
  }, [hidden, animationLength, index, duration, last, playing, looping, speed]);

  useEffect(() => {
    const row = strip.current;
    const button = row?.children[index];
    if (!row || !button) return;
    // Keep the playhead visible without moving the page or a parent inspector.
    const bounds = row.getBoundingClientRect();
    const active = button.getBoundingClientRect();
    if (active.left < bounds.left + 3 || active.right > bounds.right - 3) {
      row.scrollLeft += active.left - bounds.left - (row.clientWidth - active.width) / 2;
    }
  }, [index, preview?.frames.length]);

  const [x, y, w, h] = frame?.rect ?? [0, 0, image.width, image.height];
  const crop = !!frame && (preview?.kind !== "tiles" || tiled);
  const extent = crop ? Math.max(w, h) : Math.max(image.width, image.height);
  const fitted = previewSize / (extent * (tiled ? 3 : 1));
  const fitScale = fitted >= 1 ? Math.floor(fitted) : fitted;
  const scale = zoom === "fit" ? fitScale : Number(zoom);
  const cells = tiled ? 9 : 1;
  const artwork = <div className="transparency">
    {crop ? <div className="pixel-crop" role="img" aria-label={image.title}
      style={{ gridTemplateColumns: `repeat(${tiled ? 3 : 1}, ${w * scale}px)` }}>
      {Array.from({ length: cells }, (_, cell) => <div key={cell} aria-hidden="true" style={{ width: w * scale, height: h * scale }}>
        <img alt="" src={src} onError={onImageError} style={{ width: image.width * scale, height: image.height * scale, left: -x * scale, top: -y * scale }} />
      </div>)}
    </div> : studio ? <img alt={image.title} src={src} width={image.width} height={image.height} onError={onImageError}
      style={{ width: image.width * scale, height: "auto" }} />
      : <img alt={image.title} src={src} width={192} height={192} onError={onImageError} />}
  </div>;
  const canvas = studio ? <div className="pf-detail-preview-surface" data-backdrop={background}>
    <div className="pf-preview-toolbar">
      <div className="pf-preview-background" role="group" aria-label={t.backdrop}>
        {sceneLabel && <button type="button" data-swatch="scene" title={sceneLabel} aria-label={sceneLabel}
          aria-pressed={background === "scene"} onClick={() => setBackground("scene")} />}
        {(["checker", "light", "dark"] as const).map(choice => <button type="button" key={choice}
          data-swatch={choice} title={t[choice]} aria-label={t[choice]} aria-pressed={background === choice}
          onClick={() => setBackground(choice)} />)}
      </div>
      <label className="pf-detail-zoom"><StudioIcon name="search" /><span className="pf-detail-sr">{studio.zoom}</span>
        <select value={zoom} onChange={event => setZoom(event.target.value)}>
          <option value="fit">{studio.fit}</option>
          {[1, 2, 4, 8].map(value => <option key={value} value={value}>{value * 100}%</option>)}
        </select>
      </label>
    </div>
    <div className="pf-preview-stage">
      <div className="pf-detail-preview-viewport" ref={viewport}>{artwork}</div>
      {overlaySteps && <>
        <button className="pw-frame-step pw-frame-step-previous" type="button" aria-label={t.previousFrame}
          disabled={index === 0} onClick={() => seek(index - 1)}>
          <StudioIcon name="chevron-right" />
        </button>
        <button className="pw-frame-step pw-frame-step-next" type="button" aria-label={t.nextFrame}
          disabled={last} onClick={() => seek(index + 1)}>
          <StudioIcon name="chevron-right" />
        </button>
      </>}
    </div>
  </div> : artwork;

  if (!preview || !frame) return <>{canvas}{actions}</>;

  return (
    <>
      {canvas}
      {actions}
      {preview.kind === "layers" && (
        <div className="preview-option">
          <label htmlFor={`${phaseId}-layer`}>{t.layer}</label>
          <select id={`${phaseId}-layer`} value={index} onChange={event => setIndex(Number(event.target.value))}>
            {preview.frames.map((item, value) => <option key={item.name} value={value}>
              {t.layers[item.name as keyof typeof t.layers] ?? item.name}</option>)}
          </select>
        </div>
      )}
      {preview.kind === "tiles" && (
        <div className="preview-tools">
          <button className="outline" type="button" aria-pressed={tiled} onClick={() => setTiled(value => !value)}>{t.tilePreview}</button>
          {tiled && <label className="preview-option">{t.tile}
            <select value={index} onChange={event => setIndex(Number(event.target.value))}>
              {preview.frames.map((item, value) => <option key={item.name} value={value}>{item.name}</option>)}
            </select>
          </label>}
        </div>
      )}
      {preview.kind === "animation" && (
        <div className="preview-tools animation-timing">
          <button className="outline" type="button" disabled={preview.frames.length < 2}
            onClick={() => {
              if (!playing && last) setIndex(0);
              setPlaying(value => !value);
            }}>
            {playing ? t.pause : t.play}
          </button>
          {preview.frames.length > 1 && <>
            <select className="pf-preview-speed" aria-label={t.speed} title={t.speed} value={speed}
              onChange={event => setSpeed(Number(event.target.value))}>
              {[0.25, 0.5, 1, 2].map(value => <option key={value} value={value}>{value}×</option>)}
            </select>
            <button type="button" className="outline pf-preview-loop" aria-pressed={looping}
              title={t.previewOnly} onClick={() => setRepeat(!looping)}>{t.repeatPreview}</button>
          </>}
          <span className="metrics" data-frame={frame.name} aria-live="off">
            {currentStage && `${stageName(t.phases,currentStage.stage,currentStage.label)} · `}
            {frame.events?.length?frame.events.join(", ")+" · ":""}{t.frame} {index + 1}/{preview.frames.length} · {frame.durationMs ?? 100} ms · {total} ms · {preview.playback === "once" ? t.once : t.loop}
          </span>
          {(overlaySteps || scrub && preview.frames.length > 1) && <input className="pw-frame-scrubber" type="range" min={0} max={preview.frames.length - 1}
            value={index} aria-label={t.frame} aria-valuetext={`${index + 1} / ${preview.frames.length}`}
            onChange={event => seek(Number(event.target.value))} />}
        </div>
      )}
      {studio && preview.kind === "animation" && preview.frames.length > 1 && <div ref={strip} className="pf-detail-frames" role="group" aria-label={studio.animationFrames}>
        {preview.frames.map((item, number) => {
          const [left, top, width, height] = item.rect;
          const size = 32 / Math.max(width, height);
          return <button type="button" className="outline" aria-pressed={number === index} key={number}
            tabIndex={number === index ? 0 : -1} onKeyDown={event => {
              const target = event.key === "ArrowLeft" ? Math.max(0, number - 1) :
                event.key === "ArrowRight" ? Math.min(preview.frames.length - 1, number + 1) :
                event.key === "Home" ? 0 : event.key === "End" ? preview.frames.length - 1 : null;
              if (target == null) return;
              event.preventDefault();
              seek(target);
              (strip.current?.children[target] as HTMLButtonElement | undefined)?.focus({ preventScroll: true });
            }}
            aria-label={`${t.frame} ${number + 1}`} onClick={() => seek(number)}>
            <span aria-hidden="true" style={{ width: width * size, height: height * size }}>
              <img alt="" src={src} loading="lazy" style={{ width: image.width * size, height: image.height * size,
                insetInlineStart: -left * size, top: -top * size }} />
            </span>
          </button>;
        })}
      </div>}
      {(chooseStage || (stageCount > 0 && !reviewControls)) && (
        <div className="preview-tools">
          {preview.stages && chooseStage && <div className="preview-option">
            <label htmlFor={phaseId}>{t.phase}</label>
            <select id={phaseId} value={currentStage?.firstFrame} onChange={event => seek(Number(event.target.value))}>
              {preview.stages.map(stage => <option value={stage.firstFrame} key={stage.stage}>{stageName(t.phases,stage.stage,stage.label)}</option>)}
            </select>
          </div>}
          {!reviewControls && <>
            <button type="button" className="outline" disabled={index === 0} onClick={() => seek(index - 1)}>{t.previousFrame}</button>
            <button type="button" className="outline" disabled={last} onClick={() => seek(index + 1)}>{t.nextFrame}</button>
          </>}
        </div>
      )}
    </>
  );
}
