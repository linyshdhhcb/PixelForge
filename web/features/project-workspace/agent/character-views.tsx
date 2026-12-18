"use client";

import { useEffect, useRef, useState } from "react";
import { media, useProjectWorkspace } from "../project-shell";
import type { Variant } from "../types";
import "./character-views.css";

const compass = { S: ["南", "South"], E: ["东", "East"], N: ["北", "North"], W: ["西", "West"] } as const;
const titles = new Map([
  ["idle", ["待机", "Idle"]],
  ["walk", ["行走", "Walk"]],
  ["cast", ["施法", "Cast"]],
] as const);
type Clip = NonNullable<Variant["artifact"]>;

function Facing({ output, phase }: { output: Clip; phase: number }) {
  const { projectId, t } = useProjectWorkspace();
  const [failed, setFailed] = useState(false);
  const source = media(projectId, output.fileId);
  const frames = output.preview?.kind === "animation" ? output.preview.frames : [];
  let time = phase * frames.reduce((ms, f) => ms + (f.durationMs ?? 100), 0);
  const frame = frames.find((f) => (time -= f.durationMs ?? 100) < 0) ?? frames.at(-1);
  if (!frame || failed) return <span>{t("预览不可用", "Unavailable")}</span>;
  const [x, y, w, h] = frame.rect;
  return (
    <span className="aw-turn-cell" data-frame={frame.name}>
      {/* The sheet is an authenticated local project asset. Keep its original pixels. */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        alt=""
        draggable={false}
        src={source}
        onError={() => setFailed(true)}
        style={{
          width: (100 * output.width) / w + "%",
          height: (100 * output.height) / h + "%",
          left: (-100 * x) / w + "%",
          top: (-100 * y) / h + "%",
        }}
      />
    </span>
  );
}

function Synchronized({
  items,
  current,
  choose,
}: {
  items: Variant[];
  current: Variant;
  choose: (item: Variant) => void;
}) {
  const { t } = useProjectWorkspace();
  const [playing, play] = useState(false);
  const [phase, seek] = useState(0);
  const ref = useRef(0);
  const duration = Math.max(
    1,
    ...items.map((item) => {
      const p = item.artifact?.preview;
      return p?.kind === "animation" ? p.frames.reduce((a, f) => a + (f.durationMs ?? 100), 0) : 0;
    }),
  );
  useEffect(() => {
    if (!playing) return;
    const suspend = () => { if (document.hidden) play(false); };
    document.addEventListener("visibilitychange", suspend);
    const start = performance.now() - ref.current * duration;
    const timer = window.setInterval(() => {
      ref.current = ((performance.now() - start) % duration) / duration;
      seek(ref.current);
    }, 32);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", suspend);
    };
  }, [playing, duration]);
  return (
    <>
      <div className="aw-turn-grid">
        {items.map((item) => {
          const v = item.slot.spec.variant;
          const label = compass[v.direction as keyof typeof compass];
          return (
            <button type="button" key={item.id} aria-pressed={current.id === item.id} onClick={() => choose(item)}>
              {item.artifact ? (
                <Facing key={item.artifact.revisionId} output={item.artifact} phase={phase} />
              ) : (
                <span>{t("未生成", "Pending")}</span>
              )}
              <span>
                {label ? t(label[0], label[1]) : v.direction}
                {v.outfit ? " · " + t("换装", "Outfit") : ""}
              </span>
            </button>
          );
        })}
      </div>
      <div className="aw-turn-clock">
        <button type="button" className="outline" onClick={() => play(!playing)}>
          {playing ? t("暂停对照", "Pause") : t("同步播放", "Play in sync")}
        </button>
        <input
          type="range"
          min="0"
          max="1000"
          value={Math.round(phase * 1000)}
          aria-label={t("动作相位", "Motion phase")}
          aria-valuetext={Math.round(phase * 100) + "%"}
          onChange={(event) => {
            play(false);
            ref.current = event.currentTarget.valueAsNumber / 1000;
            seek(ref.current);
          }}
        />
        <span>{Math.round(phase * 100)}%</span>
      </div>
    </>
  );
}

export function CharacterViews({
  variants,
  current,
  choose,
}: {
  variants: Variant[];
  current: Variant;
  choose: (item: Variant) => void;
}) {
  const { t, locale } = useProjectWorkspace();
  const now = current.slot.spec.variant;
  const group = variants.filter(
    (v) => v.planId === current.planId && v.slot.spec.character?.namespace === current.slot.spec.character?.namespace,
  );
  const actions = Array.from(new Set(group.map((v) => v.slot.spec.variant.action!)));
  const rank = (item: Variant) =>
    Object.keys(compass).indexOf(item.slot.spec.variant.direction!) + (item.slot.spec.variant.outfit ? 4 : 0);
  const siblings = group.filter((v) => v.slot.spec.variant.action === now.action).sort((a, b) => rank(a) - rank(b));
  if (group.length < 2) return null;
  return (
    <section className="aw-turn" aria-label={t("角色动作对照", "Character comparison")}>
      <div className="aw-turn-toolbar">
        <strong>{t("动作对照", "Compare motion")}</strong>
        <div role="group" aria-label={t("动作", "Action")}>
          {actions.map((action) => {
            const options = group.filter((item) => item.slot.spec.variant.action === action);
            const same = options.filter((item) => item.slot.spec.variant.direction === now.direction);
            const target = same.find((item) => item.slot.spec.variant.outfit === now.outfit) ?? same[0] ?? options[0]!;
            const names = titles.get(action as "idle" | "walk" | "cast");
            return (
              <button key={action} type="button" aria-pressed={now.action === action} onClick={() => choose(target)}>
                {names ? names[locale === "zh-CN" ? 0 : 1] : action}
              </button>
            );
          })}
        </div>
      </div>
      <Synchronized key={now.action} items={siblings} current={current} choose={choose} />
    </section>
  );
}
