"use client";
import { formatMessage, translator, type Locale, uiText } from "../../shared/i18n/locale";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { WorkspaceIcon as Icon } from "../../shared/ui/workspace-icon";
import { png } from "../project-workspace/agent/canvas/pixels";
import { frameAt, frameMs, loadIdle } from "./frames";
import "./editor.css";
import "./animation.css";

type Props = {
  locale: Locale;
  onEdit: (index: number, source: Uint8ClampedArray) => void;
  initialFrame: number;
  restoreFrame: boolean;
};
export type Sheet = Awaited<ReturnType<typeof loadIdle>>;

function Bitmap({ data, index, label }: { data: Uint8ClampedArray; index?: number; label?: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useLayoutEffect(() => {
    const ctx = ref.current?.getContext("2d");
    ctx?.putImageData(new ImageData(new Uint8ClampedArray(data), 32, 32), 0, 0);
  }, [data]);
  return <canvas ref={ref} width={32} height={32} data-frame={index}
    role={label ? "img" : undefined} aria-label={label} aria-hidden={label ? undefined : true} />;
}

export function Animation({ sheet, onLoad, ...props }: Props & { sheet?: Sheet; onLoad: (data: Sheet) => void }) {
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (sheet) return;
    const controller = new AbortController();
    const { signal } = controller;
    // A same-turn unmount (including Strict Mode replay) must not start a second fetch.
    queueMicrotask(() => {
      if (signal.aborted) return;
      loadIdle(signal, attempt > 0).then(
        data => { if (!signal.aborted) onLoad(data); },
        () => { if (!signal.aborted) setFailed(true); },
      );
    });
    return () => controller.abort();
  }, [attempt, sheet, onLoad]);

  if (failed) return <div className="pf-sample-message" role="alert">
    {uiText(props.locale, "无法打开动画样例", "Couldn’t open the animation")}
    <button type="button" onClick={() => { setFailed(false); setAttempt(n => n + 1); }}>
      {uiText(props.locale, "重试", "Retry")}
    </button>
  </div>;
  if (!sheet) return <div className="pf-sample-message" role="status">
    {uiText(props.locale, "正在加载动画…", "Loading animation…")}
  </div>;
  return <Player {...props} sheet={sheet} />;
}

function Player({ locale, onEdit, initialFrame, restoreFrame, sheet }: Props & { sheet: Sheet }) {
  const t = translator(locale);
  const { frames } = sheet;
  const [index, setIndex] = useState(() => Number.isInteger(initialFrame) && frames[initialFrame] ? initialFrame : 0);
  const [origin, setOrigin] = useState<number | null>(null);
  const [failed, setFailed] = useState(false);
  const playing = origin !== null;
  const current = frames[index];
  const label = (n: number) => formatMessage(t("第 {0} 帧", "Frame {0}"), n + 1);

  useEffect(() => {
    if (origin === null) return;
    let timer: number;
    function stop() {
      window.clearTimeout(timer);
      setOrigin(null);
    }
    const visibility = () => { if (document.hidden) stop(); };
    // Re-sample elapsed time after a delayed tick instead of accumulating drift.
    const tick = () => {
      if (document.hidden) return stop();
      const frame = frameAt(Math.floor(performance.now() - origin));
      setIndex(frame.index);
      timer = window.setTimeout(tick, frame.remaining);
    };
    tick();
    document.addEventListener("visibilitychange", visibility);
    window.addEventListener("pagehide", stop);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", visibility);
      window.removeEventListener("pagehide", stop);
    };
  }, [origin]);

  function seek(next: number) {
    setOrigin(null);
    setIndex((next + frames.length) % frames.length);
  }
  function download(strip: boolean) {
    setOrigin(null);
    try {
      const link = document.createElement("a");
      link.href = "data:image/png;base64," + (strip ? sheet.original : png(current, 32, 32));
      link.download = strip ? "pixelforge-idle.png" : `pixelforge-idle-${index + 1}.png`;
      link.click();
      setFailed(false);
    } catch { setFailed(true); }
  }
  const prev = t("上一帧", "Previous frame");
  const next = t("下一帧", "Next frame");
  return <div className="pf-sample-editor pf-sample-animation">
    <div className="pf-sample-stage">
      <Bitmap data={current} index={index} label={t("待机动作", "Idle animation") + " · " + label(index)} />
    </div>
    <div className="pf-sample-controls">
      <div className="pf-sample-row">
        <div>
          <h3>{t("待机动作", "Idle animation")}</h3>
          <small>32 × 32 px</small>
        </div>
        <div className="pf-sample-tools">
          <button type="button" aria-label={prev} title={prev} onClick={() => seek(index - 1)}>
            <Icon name="chevron-right" className="pf-frame-back" />
          </button>
          <button type="button" className="pf-frame-play"
            onClick={() => setOrigin(playing ? null : performance.now() - index * frameMs)}>
            {playing ? t("暂停", "Pause") : t("播放", "Play")}
          </button>
          <button type="button" aria-label={next} title={next} onClick={() => seek(index + 1)}>
            <Icon name="chevron-right" />
          </button>
        </div>
      </div>
      <div>
        <h4>{t("序列帧", "Frames")}<small>{frameMs} {t("ms / 帧", "ms per frame")} · {index + 1} / {frames.length}</small></h4>
        <div className="pf-frame-strip">
          {frames.map((data, i) =>
            <button type="button" key={i} autoFocus={restoreFrame && i === initialFrame}
              aria-label={label(i)} aria-pressed={i === index} onClick={() => seek(i)}>
              <Bitmap data={data} />
              <span>{i + 1}</span>
            </button>
          )}
        </div>
      </div>
      <div className="pf-frame-actions">
        <button type="button" className="pf-sample-primary" onClick={() => { setOrigin(null); onEdit(index, current.slice()); }}>
          <Icon name="edit" />{t("复制当前帧编辑", "Edit a copy of this frame")}
        </button>
        <button type="button" aria-label={t("下载当前帧 PNG", "Download frame PNG")} onClick={() => download(false)}>
          <Icon name="download" />{t("当前帧 PNG", "Frame PNG")}
        </button>
        <button type="button" aria-label={t("下载序列图 PNG", "Download sheet PNG")} onClick={() => download(true)}>
          <Icon name="download" />{t("序列图 PNG", "Sheet PNG")}
        </button>
        {failed && <small role="alert">{t("下载失败，请重试。", "Download failed. Try again.")}</small>}
      </div>
    </div>
  </div>;
}
