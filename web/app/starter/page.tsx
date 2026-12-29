"use client";
import { uiText } from "../../shared/i18n/locale";
import { online, samples } from "../../shared/demo";
import { useRef, useState, useEffect } from "react";
import Link from "next/link";
import { api } from "../../shared/api-client";
import { useWorkspace } from "../../shared/layout/app-shell";
import { WorkspaceIcon as Icon } from "../../shared/ui/workspace-icon";
import { engine, loadImages, type SceneEngine } from "../../features/project-workspace/review/scene/renderer";
import { Recipe } from "../../features/starter/recipe";
import type { SceneSnapshot, Facing } from "../../../src/contracts/scene-preview";
import "../../features/project-workspace/review/scene/scene.css";

export default function Starter() {
  const { locale } = useWorkspace();
  const canvas = useRef<HTMLCanvasElement>(null),
    runner = useRef<SceneEngine | null>(null);
  const [s, set] = useState<SceneSnapshot>(),
    [near, close] = useState(false),
    [paused, pause] = useState(false),
    [error, fail] = useState(false),
    [attempt, retry] = useState(0);
  useEffect(() => {
    const ctrl = new AbortController(),
      signal = ctrl.signal,
      game = engine(canvas.current!, close, pause);
    runner.current = game;
    async function start() {
      const { demo } = await api<{ demo: { projectId: string } | null }>("/api/v1/projects/prj_local/starter", {
        signal,
      });
      if (!demo) throw Error("empty");
      const { snapshot } = await api<{ snapshot: SceneSnapshot }>(
        "/api/v1/projects/" + demo.projectId + "/recipes/scene",
        { signal },
      );
      const pack = await loadImages(snapshot, signal);
      if (signal.aborted) {
        pack.release();
        return;
      }
      game.present(pack);
      set(snapshot);
    }
    void start().catch(() => {
      if (!signal.aborted) fail(true);
    });
    return () => {
      ctrl.abort();
      game.destroy();
      runner.current = null;
    };
  }, [attempt]);
  const direction = (d: Facing, angle: number, label: string) => (
    <button
      type="button"
      aria-label={label}
      className={"scene-dir scene-" + d}
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        runner.current?.act(d);
      }}
      onLostPointerCapture={() => runner.current?.clear()}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          runner.current?.act(d);
        }
      }}
      onKeyUp={() => runner.current?.clear()}
      onBlur={() => runner.current?.clear()}
    >
      <span style={{ transform: "rotate(" + angle + "deg)" }}>
        <Icon name="chevron-right" />
      </span>
    </button>
  );
  const godotLink = (href: string) => (
    <a className="pf-recipe-btn pf-remix" href={href} download>
      <Icon name="download" />
      {uiText(locale, "下载 Godot 4.3 工程", "Download Godot 4.3 project")}
    </a>
  );
  return (
    <main className="pf-demo">
      <header>
        <Link href="/">{uiText(locale, "首页", "Home")}</Link> / {online ? (uiText(locale, "在线试玩", "Play demo")) : uiText(locale, "离线示例", "Offline demo")}
        <h1>{uiText(locale, "深渊魔剑 · 遗忘地窖", "Abyss Blade · Forgotten Crypt")}</h1>
      </header>
      {error ? (
        <p role="alert">
          {uiText(locale, "示例未安装或文件不完整。", "Demo is missing or incomplete.")}{" "}
          <button
            className="pf-recipe-btn"
            onClick={() => {
              fail(false);
              retry((n) => n + 1);
            }}
          >
            {uiText(locale, "重试", "Retry")}
          </button>
        </p>
      ) : (
        !s && !online && <p role="status">{uiText(locale, "加载本地场景…", "Loading local scene…")}</p>
      )}
      <div className="pf-demo-layout">
        <section className="scene-play">
          <div className="scene-viewport">
            <canvas
              data-ready={!!s}
              tabIndex={0}
              ref={canvas}
              aria-label={
                uiText(locale, "深渊魔剑，方向键移动，E 交互，空格施法", "Abyss Blade, arrows to move, E to interact, Space to cast")
              }
            />
          </div>
          {s && (
            <>
              <div className="scene-controls">
                <div className="scene-pad">
                  {direction("N", -90, uiText(locale, "上", "Up"))}
                  {direction("W", 180, uiText(locale, "左", "Left"))}
                  {direction("E", 0, uiText(locale, "右", "Right"))}
                  {direction("S", 90, uiText(locale, "下", "Down"))}
                </div>
                <div className="pf-starter-row">
                  <button className="pf-recipe-btn" disabled={paused} onClick={() => runner.current?.act("cast")}>
                    <Icon name="bolt" />
                    {uiText(locale, "施法", "Cast")}
                  </button>
                  <button
                    className="pf-recipe-btn"
                    disabled={!near || paused}
                    onClick={() => runner.current?.act("interact")}
                  >
                    {uiText(locale, "激活传送门", "Activate")}
                  </button>
                  <button className="pf-recipe-btn" onClick={() => runner.current?.pause(!paused)}>
                    {paused ? (uiText(locale, "继续", "Resume")) : uiText(locale, "暂停", "Pause")}
                  </button>
                </div>
              </div>
              <p>
                {uiText(locale, "沿小路走到封印门前激活传送门。聚焦画面后可用方向键移动，E 交互，空格施法。", "Follow the path to activate the portal. Focus the scene to use arrows, E and Space.")}
              </p>
            </>
          )}
        </section>
        {(online || s) && (
          <aside>
            {online && <>
              <h2>{uiText(locale, "Godot 4.3 像素游戏示例", "Godot 4.3 pixel game demo")}</h2>
              <p>{uiText(locale, "操控魔剑士施法并开启传送门。无需密钥即可下载示例，解压后用 Godot 4.3 打开 project.godot，按 F5 运行。", "Cast a spell and open the portal. Download the demo without a key, unzip it, open project.godot in Godot 4.3 and press F5.")}</p>
              {godotLink(samples + "/godot.zip")}
            </>}
            {s && <h2>{uiText(locale, "场景素材", "Scene assets")}</h2>}
            {s && [s.interaction, s.spell, s.moves["S-walk"], ...s.objects].map((item) => (
              <Link
                key={item.assetId}
                className="pf-demo-item"
                href={"/library?project=" + s.projectId + "&asset=" + item.assetId + "&revision=" + item.revisionId}
              >
                {item.title}
                <Icon name="chevron-right" />
              </Link>
            ))}
            {s && <Recipe project={s.projectId} id={s.interaction.revisionId} />}
            {s && <Link href={"/library?project=" + s.projectId}>{uiText(locale, "查看全部场景素材", "Explore all assets")}</Link>}
            {!online && s && godotLink("/api/v1/projects/" + s.projectId + "/recipes/godot")}
            <small>{online ? "PixelForge · MIT" : uiText(locale, "本地示例 · MIT 许可 · 无需模型", "Local demo · MIT · No model needed")}</small>
          </aside>
        )}
      </div>
    </main>
  );
}
