import { useEffect, useId, useRef, useState } from "react";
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
  autoPlay?: boolean;
  stagePicker?: boolean;
  reviewControls?: boolean;
  scrub?: boolean;
  maxPreviewSize?: number;
  onImageError?: () => void;
};

export function AssetPreview({ image, src, preview, t, studio, autoPlay = false, stagePicker = true, reviewControls = false, scrub = false,
    maxPreviewSize = 300, onImageError }: Props) {
  const [index, setIndex] = useState(0);
  const [playing, setPlaying] = useState(() => autoPlay && preview?.kind === "animation" &&
    preview.playback === "once" && typeof window !== "undefined" && !window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  const [tiled, setTiled] = useState(false);
  const phaseId = useId();
  const viewport = useRef<HTMLDivElement>(null);
  const [previewSize, setPreviewSize] = useState(192);
  const [zoom, setZoom] = useState("fit");

  useEffect(() => {
    if (!studio || !viewport.current) return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setPreviewSize(Math.min(maxPreviewSize, Math.max(80, entry.contentRect.width - 20)));
    });
    observer.observe(viewport.current);
    return () => observer.disconnect();
  }, [studio, maxPreviewSize]);
  const frame = preview?.frames[index];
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
    if (!playing || preview?.kind !== "animation" || !frame) return;
    const next = window.setTimeout(() => {
      if (last && preview.playback === "once") setPlaying(false);
      else setIndex(current => (current + 1) % preview.frames.length);
    }, frame.durationMs ?? 100);
    return () => window.clearTimeout(next);
  }, [frame, last, playing, preview]);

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
  const canvas = studio ? <div className="pf-detail-preview-surface">
    <label className="pf-detail-zoom"><StudioIcon name="search" /><span className="pf-detail-sr">{studio.zoom}</span>
      <select value={zoom} onChange={event => setZoom(event.target.value)}>
        <option value="fit">{studio.fit}</option>
        {[1, 2, 4, 8].map(value => <option key={value} value={value}>{value * 100}%</option>)}
      </select>
    </label>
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
  </div> : artwork;

  if (!preview || !frame) return canvas;

  return (
    <>
      {canvas}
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
              if (!playing && last && preview.playback === "once") setIndex(0);
              setPlaying(value => !value);
            }}>
            {playing ? t.pause : t.play}
          </button>
          <span className="metrics" data-frame={frame.name} aria-live="off">
            {currentStage && `${t.phases[currentStage.stage]} · `}
            {t.frame} {index + 1}/{preview.frames.length} · {frame.durationMs ?? 100} ms · {total} ms · {preview.playback === "once" ? t.once : t.loop}
          </span>
          {(overlaySteps || scrub && preview.frames.length > 1) && <input className="pw-frame-scrubber" type="range" min={0} max={preview.frames.length - 1}
            value={index} aria-label={t.frame} aria-valuetext={`${index + 1} / ${preview.frames.length}`}
            onChange={event => seek(Number(event.target.value))} />}
        </div>
      )}
      {studio && preview.kind === "animation" && preview.frames.length > 1 && <div className="pf-detail-frames" role="group" aria-label={studio.animationFrames}>
        {preview.frames.map((item, number) => {
          const [left, top, width, height] = item.rect;
          const size = 32 / Math.max(width, height);
          return <button type="button" className="outline" aria-pressed={number === index} key={number}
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
              {preview.stages.map(stage => <option value={stage.firstFrame} key={stage.stage}>{t.phases[stage.stage]}</option>)}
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
