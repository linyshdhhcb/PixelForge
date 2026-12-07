import { useEffect, useRef } from "react";
import type { AssetPreview } from "../../../src/contracts/asset-plan";
import type { LibraryCoverFrame } from "../../../src/contracts/library-view";

const atlasOffset = (x: number, y: number, width: number, height: number) =>
  `translate(${-100 * x / width}%, ${-100 * y / height}%)`;

function atlasAnimation(preview: AssetPreview | undefined, width: number, height: number, cellWidth: number, cellHeight: number) {
  if (preview?.kind !== "animation" || !Array.isArray(preview.frames) || preview.frames.length < 2) return;
  let duration = 0;
  const steps = [];
  for (const frame of preview.frames) {
    if (!Array.isArray(frame?.rect)) return;
    const [x, y, w, h] = frame.rect;
    const hold = frame.durationMs ?? 100;
    if (w !== cellWidth || h !== cellHeight || !Number.isInteger(x) || !Number.isInteger(y) ||
        x < 0 || y < 0 || x + w > width || y + h > height || !Number.isFinite(hold) || hold <= 0) return;
    steps.push({ at: duration, transform: atlasOffset(x, y, width, height) });
    duration += hold;
  }
  const keyframes = steps.map(({ at, transform }) => ({ offset: at / duration, transform, easing: "steps(1, end)" }));
  keyframes.push({ ...keyframes[0]!, offset: 1 });
  return { keyframes, duration };
}

export function AssetCardPoster({ src, crop, metadata, play }: {
  src: string; crop: LibraryCoverFrame; metadata?: string; play: boolean;
}) {
  const image = useRef<HTMLImageElement>(null);
  const setPlayback = useRef<(playing: boolean) => void>(null);
  const { width, height, rect: [x, y, w, h] } = crop;

  useEffect(() => {
    const target = image.current;
    const poster = target?.parentElement;
    if (!metadata || !target || !poster) return;
    const controller = new AbortController();
    let animation: Animation | undefined;
    let requested = false;
    let visible = false;
    let enabled = false;
    const canPlay = () => enabled && visible && !document.hidden;

    const sync = () => {
      if (!canPlay()) { animation?.pause(); return; }
      if (animation) { animation.play(); return; }
      if (requested) return;
      requested = true;
      void fetch(metadata, { signal: controller.signal }).then(async response => {
        if (!response.ok) return;
        const { preview } = await response.json() as { preview?: AssetPreview };
        const motion = atlasAnimation(preview, width, height, w, h);
        if (!motion || controller.signal.aborted) return;
        animation = target.animate(motion.keyframes, { duration: motion.duration, iterations: Infinity });
        if (!canPlay()) animation.pause();
      }).catch(() => {
        // Keep the poster if frame metadata is unavailable.
      });
    };

    setPlayback.current = value => { enabled = value; sync(); };
    const observer = new IntersectionObserver(([entry]) => {
      visible = Boolean(entry?.isIntersecting);
      sync();
    });
    observer.observe(poster);
    document.addEventListener("visibilitychange", sync);
    return () => {
      setPlayback.current = null;
      observer.disconnect();
      document.removeEventListener("visibilitychange", sync);
      controller.abort();
      animation?.cancel();
    };
  }, [metadata, width, height, w, h]);

  useEffect(() => { setPlayback.current?.(play); }, [play, metadata, width, height, w, h]);

  return <span className="pf-library-poster" aria-hidden="true"
    style={{ aspectRatio: `${w} / ${h}`, width: `min(100cqw, calc(100cqh * ${w / h}))` }}>
    <img ref={image} src={src} alt="" width={width} height={height} loading="lazy" decoding="async"
      style={{ width: `${100 * width / w}%`, height: `${100 * height / h}%`, transform: atlasOffset(x, y, width, height) }} />
  </span>;
}
