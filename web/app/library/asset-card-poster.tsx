import { useEffect, useRef, useState } from "react";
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
    if (w !== cellWidth || h !== cellHeight || ![x, y, w, h].every(Number.isInteger) || w <= 0 || h <= 0 ||
        x < 0 || y < 0 || x + w > width || y + h > height || !Number.isFinite(hold) || hold <= 0) return;
    steps.push({ at: duration, transform: atlasOffset(x, y, width, height) });
    duration += hold;
  }
  const keyframes = steps.map(({ at, transform }) => ({ offset: at / duration, transform, easing: "steps(1, end)" }));
  keyframes.push({ ...keyframes[0]!, offset: 1 });
  return { keyframes, duration };
}

export function AssetCardPoster({ src, crop, metadata, play }: {
  src: string; crop?: LibraryCoverFrame; metadata?: string; play: boolean;
}) {
  const image = useRef<HTMLImageElement>(null);
  const setPlayback = useRef<(playing: boolean) => void>(null);
  const [inferredCrop, setInferredCrop] = useState<LibraryCoverFrame>();

  useEffect(() => {
    const target = image.current;
    const poster = target?.parentElement;
    if (!metadata || !target || !poster) return;
    const controller = new AbortController();
    let animation: Animation | undefined;
    let motion: ReturnType<typeof atlasAnimation>;
    let requested = false;
    let visible = false;
    let enabled = false;

    const sync = () => {
      if (!visible || document.hidden) { animation?.pause(); return; }
      if (motion) {
        if (!enabled) animation?.pause();
        else if (animation) animation.play();
        else animation = target.animate(motion.keyframes, { duration: motion.duration, iterations: Infinity });
        return;
      }
      if (requested || (!enabled && crop)) return;
      requested = true;
      void fetch(metadata, { signal: controller.signal }).then(async response => {
        if (!response.ok) return;
        const { preview } = await response.json() as { preview?: AssetPreview };
        const rect = crop?.rect ?? (preview?.kind === "animation" && preview.frames?.[0]?.rect);
        if (!Array.isArray(rect)) return;
        if (!crop) await target.decode();
        if (controller.signal.aborted) return;
        const width = crop?.width ?? target.naturalWidth;
        const height = crop?.height ?? target.naturalHeight;
        motion = atlasAnimation(preview, width, height, rect[2], rect[3]);
        if (!motion) return;
        if (!crop) setInferredCrop({ width, height, rect });
        sync();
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
  }, [metadata, crop]);

  useEffect(() => { setPlayback.current?.(play); }, [play, metadata, crop]);

  const frame = crop ?? inferredCrop;
  const [x, y, w, h] = frame?.rect ?? [0, 0, 1, 1];
  return <span className="pf-library-poster" aria-hidden="true" data-cropped={Boolean(frame)}
    style={frame ? { aspectRatio: `${w} / ${h}`, width: `min(100cqw, calc(100cqh * ${w / h}))` } : undefined}>
    <img ref={image} src={src} alt="" width={frame?.width ?? 192} height={frame?.height ?? 144} loading="lazy" decoding="async"
      style={frame ? { width: `${100 * frame.width / w}%`, height: `${100 * frame.height / h}%`,
        transform: atlasOffset(x, y, frame.width, frame.height) } : undefined} />
  </span>;
}
