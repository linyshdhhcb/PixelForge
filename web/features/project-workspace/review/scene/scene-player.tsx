"use client";
import Link from "next/link";
import { useState, useRef, useEffect, type ReactNode } from "react";
import { api } from "../../../../shared/api-client";
import { WorkspaceIcon as Icon } from "../../../../shared/ui/workspace-icon";
import { useProjectWorkspace, media } from "../../project-shell";
import { projectLink } from "../../../projects/project-workspace-links";
import { useProjectQuery } from "../../workspace-ui";
import type { SceneSnapshot, SceneSource, Facing } from "../../../../../src/contracts/scene-preview";
import type { SceneState } from "../../../../../src/domain/scenes/playback";
import { engine, counts, loadImages, type Selection, type SceneEngine } from "./renderer";
import "./scene.css";

type Stored = { digest: string; state: SceneState; paused: boolean; scroll: number };
export default function ScenePlayer({ fallback }: { fallback: ReactNode }) {
  const { projectId, base, t } = useProjectWorkspace();
  const { query } = useProjectQuery();
  const canvas = useRef<HTMLCanvasElement>(null),
    runtime = useRef<SceneEngine | null>(null);
  const [snapshot, show] = useState<SceneSnapshot>(),
    [choice, select] = useState<Selection>();
  const [paused, setPaused] = useState(false),
    [close, near] = useState(false);
  const [loading, wait] = useState(true),
    [error, fail] = useState(""),
    [again, retry] = useState(0);
  const [setId, switchTo] = useState(query.get("sceneSet") ?? ""),
    [interaction, attach] = useState(query.get("sceneProp") ?? "");
  const candidate = query.get("sceneCandidate") === "1";
  const key = "pixelforge:scene:" + projectId;
  const first = useRef(true);
  const visible = !!snapshot;
  useEffect(() => {
    if (visible) {
      const el = canvas.current?.closest(".scene-play")?.querySelector(".scene-toolbar");
      el?.scrollIntoView({ block: "start", behavior: "instant" });
    }
  }, [visible]);
  useEffect(() => {
    const el = canvas.current!;
    const player = engine(el, near, setPaused);
    runtime.current = player;
    if (process.env.NEXT_PUBLIC_PIX_SCENE_TEST === "1")
      Object.assign(window, { __scene: player, __sceneCounts: counts });
    return () => {
      player.destroy();
      runtime.current = null;
      if (process.env.NEXT_PUBLIC_PIX_SCENE_TEST === "1") Object.assign(window, { __scene: null });
    };
  }, []);
  useEffect(() => {
    const start = performance.now(),
      ctrl = new AbortController(),
      signal = ctrl.signal,
      player = runtime.current!;
    const args = new URLSearchParams();
    if (setId) args.set("setId", setId);
    if (candidate) args.set("candidate", "1");
    if (interaction) args.set("interaction", interaction);
    wait(true);
    fail("");
    async function open() {
      const result = await api<{ enabled: boolean; snapshot: SceneSnapshot }>(base + "/scene?" + args, { signal });
      if (!result.enabled) throw Error("disabled");
      const s = result.snapshot;
      if (s.projectId !== projectId || (setId && setId !== s.setId) || (s.candidate && (!candidate || !setId)))
        throw Error("foreign_scene");
      const pack = await loadImages(s, signal);
      if (signal.aborted || runtime.current !== player) {
        pack.release();
        return;
      }
      let restore: Stored | undefined;
      if (first.current && setId)
        try {
          const saved = JSON.parse(sessionStorage.getItem(key) ?? "null");
          if (saved?.digest === s.digest) restore = saved;
        } catch {}
      first.current = false;
      player.present(pack, restore?.state);
      if (restore) {
        player.pause(restore.paused);
        canvas.current!.parentElement!.scrollLeft = restore.scroll;
      }
      show(s);
      select(undefined);
      wait(false);
      const url = new URL(location.href);
      url.searchParams.set("sceneSet", s.setId);
      url.searchParams.set("sceneProp", s.interaction.revisionId);
      url.searchParams.set("view", "scene");
      history.replaceState(history.state, "", url);
      performance.measure("pixelforge.scene.ready", {
        start,
        end: performance.now(),
        detail: { missing: s.integrity.missing, checked: s.integrity.checked },
      });
    }
    open().catch((e) => {
      if (signal.aborted) return;
      wait(false);
      fail(e.message === "not_found" || e.message === "disabled" ? "static" : "error");
    });
    return () => ctrl.abort();
  }, [base, projectId, setId, interaction, again, candidate, key]);
  function inspect(item?: Selection) {
    if (!item) return;
    runtime.current?.pause(true);
    select(item);
  }
  function keep() {
    const v = runtime.current?.state();
    if (v && snapshot)
      try {
        sessionStorage.setItem(
          key,
          JSON.stringify({
            state: v,
            digest: snapshot.digest,
            paused: v.paused,
            scroll: canvas.current!.parentElement!.scrollLeft,
          }),
        );
      } catch {}
  }
  const dir = (d: Facing, label: string, angle: number) => (
    <button
      type="button"
      key={d}
      className={"scene-dir scene-" + d}
      aria-label={label}
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        runtime.current?.act(d);
      }}
      onLostPointerCapture={() => runtime.current?.clear()}
      onKeyDown={(e) => {
        if (e.key === " " || e.key === "Enter") {
          e.preventDefault();
          runtime.current?.act(d);
        }
      }}
      onKeyUp={() => runtime.current?.clear()}
      onBlur={() => runtime.current?.clear()}
    >
      <span style={{ transform: "rotate(" + angle + "deg)" }}>
        <Icon name="chevron-right" />
      </span>
    </button>
  );
  function refLink(src: SceneSource, action: string, time: number) {
    const q = new URLSearchParams({
      revisionId: src.revisionId,
      assetId: src.assetId,
      sceneAction: action,
      sceneMs: String(Math.round(time)),
    });
    if (src.planId) q.set("planId", src.planId);
    return projectLink(projectId, "review", q);
  }
  return (
    <div className="scene-play">
      {loading && <p role="status">{t("正在核对场景文件…", "Checking scene files…")}</p>}
      {error && (
        <div role="alert">
          {error === "static"
            ? t("没有可用的互动版本，保留静态预览。", "Interactive scene unavailable. Showing the static preview.")
            : t("场景文件缺失或校验失败，未切换版本。", "Missing or invalid scene files. Version unchanged.")}{" "}
          <button type="button" className="outline" onClick={() => retry((n) => n + 1)}>
            {t("重试", "Retry")}
          </button>
        </div>
      )}
      {!snapshot && error && fallback}
      {snapshot && (
        <div className="scene-toolbar">
          <label>
            {t("场景版本", "Version")}
            <select
              value={loading && setId ? setId : snapshot.setId}
              onChange={(e) => {
                switchTo(e.target.value);
                attach("");
              }}
            >
              {snapshot.versions
                .filter((v) => !v.candidate || candidate)
                .map((v) => (
                  <option key={v.id} value={v.id}>
                    V{v.number} ·{" "}
                    {v.candidate ? t("候选", "Candidate") : v.current ? t("交付版", "Release") : t("历史版", "History")}
                  </option>
                ))}
            </select>
          </label>
          <label>
            {t("交互道具", "Interactable")}
            <select
              value={loading && interaction ? interaction : snapshot.interaction.revisionId}
              onChange={(e) => attach(e.target.value)}
            >
              {snapshot.props.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
        </div>
      )}
      <div hidden={!snapshot} className="scene-viewport">
        <canvas
          tabIndex={0}
          ref={canvas}
          aria-label={t(
            "场景，方向键或 WASD 移动，E 交互，空格施法",
            "Scene. Move with arrows or WASD. E interacts. Space casts.",
          )}
          data-version={snapshot?.setId}
          onClick={(e) => inspect(runtime.current?.point(e.clientX, e.clientY))}
        />
      </div>
      {snapshot && (
        <>
          <div className="scene-controls">
            <div className="scene-pad">
              {dir("N", t("向上", "Up"), -90)}
              {dir("W", t("向左", "Left"), 180)}
              {dir("E", t("向右", "Right"), 0)}
              {dir("S", t("向下", "Down"), 90)}
            </div>
            <div className="scene-actions">
              <button type="button" className="primary" onClick={() => runtime.current?.act("cast")}>
                <Icon name="bolt" />
                {t("施法", "Cast")}
              </button>
              <button
                type="button"
                className="outline"
                disabled={!close}
                onClick={() => runtime.current?.act("interact")}
              >
                {t("交互", "Interact")}
              </button>
              <button type="button" className="outline" onClick={() => runtime.current?.pause(!paused)}>
                {paused ? t("播放", "Play") : t("暂停", "Pause")}
              </button>
              <button type="button" className="outline" onClick={() => runtime.current?.step()}>
                {t("逐帧", "Step")}
              </button>
            </div>
          </div>
          <p className="scene-guide">
            {close ? t("可交互", "In range") : t("靠近门口后交互", "Approach the door to interact")} ·{" "}
            {t("聚焦画面后使用方向键、E 和空格", "Focus canvas for arrows, E and Space")}
          </p>
          <div className="scene-pick" role="group" aria-label={t("定位素材", "Inspect assets")}>
            <button type="button" className="outline" onClick={() => inspect(runtime.current?.select("actor"))}>
              {t("角色", "Character")}
            </button>
            {[...snapshot.objects, snapshot.interaction, snapshot.spell].map((o) => (
              <button
                key={o.revisionId}
                type="button"
                className="outline"
                aria-pressed={choice?.source.revisionId === o.revisionId}
                onClick={() =>
                  inspect(runtime.current?.select(o.revisionId) ?? { source: o, time: 0, frame: 0, action: "cast" })
                }
              >
                {o.title}
              </button>
            ))}
          </div>
          {choice && (
            <div className="scene-target" role="status">
              <strong>{choice.source.title}</strong> · {Math.round(choice.time)} ms · {t("第", "Frame ")}
              {choice.frame + 1}
              {t(" 帧", "")}
              <Link className="outline" href={refLink(choice.source, choice.action, choice.time)} onClick={keep}>
                {t("定位到验收", "Open in review")}
              </Link>
              <a className="outline" download href={media(projectId, choice.source.fileId) + "/download?format=png"}>
                {t("下载原图", "Download PNG")}
              </a>
            </div>
          )}
        </>
      )}
    </div>
  );
}
