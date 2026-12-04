import { useEffect, useState } from "react";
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
  const frame = preview?.frames[index];

  useEffect(() => {
    if (!playing || preview?.kind !== "animation" || !frame) return;
    const next = window.setTimeout(() => setIndex(current => (current + 1) % preview.frames.length), frame.durationMs ?? 100);
    return () => window.clearTimeout(next);
  }, [frame, playing, preview]);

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
        <label className="preview-option">{t.layer}
          <select value={index} onChange={event => setIndex(Number(event.target.value))}>
            {preview.frames.map((item, value) => <option key={item.name} value={value}>
              {t.layers[item.name as keyof typeof t.layers] ?? item.name}</option>)}
          </select>
        </label>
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
        <button className="outline preview-play" type="button" onClick={() => setPlaying(value => !value)}>
          {playing ? t.pause : t.play}
        </button>
      )}
    </>
  );
}
