import { useEffect, useId, useState } from "react";
import type { AssetPreview as AssetPreviewData } from "../../src/contracts/asset-plan";
import type { copy } from "./prop-copy";

type Props = {
  image: { title: string; width: number; height: number };
  src: string;
  preview?: AssetPreviewData;
  t: (typeof copy)[keyof typeof copy];
};

export function AssetPreview({ image, src, preview, t }: Props) {
  const [index, setIndex] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [tiled, setTiled] = useState(false);
  const phaseId = useId();
  const frame = preview?.frames[index];
  const last = index === (preview?.frames.length ?? 0) - 1;
  const total = preview?.frames.reduce((ms, item) => ms + (item.durationMs ?? 100), 0);
  const currentStage = preview?.stages?.findLast(stage => index >= stage.firstFrame);

  useEffect(() => {
    if (!playing || preview?.kind !== "animation" || !frame) return;
    const next = window.setTimeout(() => {
      if (last && preview.playback === "once") setPlaying(false);
      else setIndex(current => (current + 1) % preview.frames.length);
    }, frame.durationMs ?? 100);
    return () => window.clearTimeout(next);
  }, [frame, last, playing, preview]);

  if (!preview || !frame) {
    return <div className="transparency"><img alt={image.title} src={src} width={192} height={192} /></div>;
  }

  const [x, y, w, h] = frame.rect;
  const crop = preview.kind !== "tiles" || tiled;
  const scale = crop ? Math.min(192 / (tiled ? 3 * w : w), 192 / (tiled ? 3 * h : h)) : 1;
  const cells = tiled ? 9 : 1;

  return (
    <>
      <div className="transparency">
        {crop ? (
          <div className="pixel-crop" role="img" aria-label={image.title}
            style={{ gridTemplateColumns: `repeat(${tiled ? 3 : 1}, ${w * scale}px)` }}>
            {Array.from({ length: cells }, (_, cell) => (
              <div key={cell} aria-hidden="true" style={{ width: w * scale, height: h * scale }}>
                <img alt="" src={src} style={{ width: image.width * scale, height: image.height * scale,
                  left: -x * scale, top: -y * scale }} />
              </div>
            ))}
          </div>
        ) : <img alt={image.title} src={src} width={192} height={192} />}
      </div>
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
          <span className="metrics" data-frame={frame.name}>
            {currentStage && `${t.phases[currentStage.stage]} · `}
            {t.frame} {index + 1}/{preview.frames.length} · {frame.durationMs ?? 100} ms · {total} ms · {preview.playback === "once" ? t.once : t.loop}
          </span>
        </div>
      )}
      {!!preview.stages?.length && (
        <div className="preview-tools">
          {preview.stages.length > 1 && <div className="preview-option">
            <label htmlFor={phaseId}>{t.phase}</label>
            <select id={phaseId} value={currentStage?.firstFrame} onChange={event => {
              setPlaying(false);
              setIndex(Number(event.target.value));
            }}>
              {preview.stages.map(stage => <option value={stage.firstFrame} key={stage.stage}>{t.phases[stage.stage]}</option>)}
            </select>
          </div>}
          <button type="button" className="outline" disabled={index === 0} onClick={() => {
            setPlaying(false);
            setIndex(index - 1);
          }}>{t.previousFrame}</button>
          <button type="button" className="outline" disabled={last} onClick={() => {
            setPlaying(false);
            setIndex(index + 1);
          }}>{t.nextFrame}</button>
        </div>
      )}
    </>
  );
}
