"use client";
import { formatMessage, uiText } from "../../shared/i18n/locale";
import { online, samples } from "../../shared/demo";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useWorkspace } from "../../shared/layout/app-shell";
import { WorkspaceIcon as Icon } from "../../shared/ui/workspace-icon";
import { api, post } from "../../shared/api-client";
import type { RecipeInfo, DraftView } from "../../../src/contracts/recipe-pack";
import "./starter.css";

export function Recipe({ project, id }: { project: string; id: string }) {
  const { locale } = useWorkspace(),
    router = useRouter();
  const [data, set] = useState<RecipeInfo>(),
    [open, expand] = useState(false),
    [error, fail] = useState(false),
    [busy, wait] = useState(false),
    [attempt, retry] = useState(0);
  const base = "/api/v1/projects/" + project + "/recipes";
  useEffect(() => {
    if (!open || data) return;
    const ctrl = new AbortController();
    fail(false);
    void api<RecipeInfo>(base + "/view/" + id, { signal: ctrl.signal })
      .then(set)
      .catch(() => {
        if (!ctrl.signal.aborted) fail(true);
      });
    return () => ctrl.abort();
  }, [base, id, open, attempt, data]);
  const item = data?.manifest.items.at(-1);
  async function copy() {
    wait(true);
    fail(false);
    try {
      const draft = await post<DraftView>(base + "/draft", { revisionId: id });
      router.push("/?from=" + project + "&draft=" + draft.draftId + "#create");
    } catch {
      fail(true);
      wait(false);
    }
  }
  return (
    <details className="pf-recipe" onToggle={(e) => expand(e.currentTarget.open)}>
      <summary>
        <Icon name="palette" />
        {uiText(locale, "查看创作配方", "Inspect recipe")}
      </summary>
      {error ? (
        <p role="alert">
          {uiText(locale, "操作失败", "Request failed")}{" "}
          <button
            type="button"
            onClick={() => {
              fail(false);
              retry((n) => n + 1);
            }}
          >
            {uiText(locale, "重试", "Retry")}
          </button>
        </p>
      ) : !item ? (
        <p role="status">{uiText(locale, "正在校验像素…", "Checking pixels…")}</p>
      ) : (
        <>
          <p>{item.origin} · MIT</p>
          <p>
            {item.width} × {item.height} px ·{" "}
            {item.frames.length
              ? formatMessage(uiText(locale, "{0} 帧", "Frames {0}"), item.frames.length)
              : uiText(locale, "静态", "Still")}{" "}
            · {uiText(locale, "依赖", "Dependencies")} {data!.manifest.items.length - 1}
          </p>
          <div className="pf-recipe-colors" aria-label={uiText(locale, "调色板", "Palette")}>
            {item.colors
              .filter((c) => !c.endsWith("00"))
              .map((c) => (
                <span key={c} title={c} style={{ backgroundColor: c }} />
              ))}
          </div>
          {item.frames.length > 0 && <p>{item.frames.map((f) => f.durationMs).join(" · ")} ms</p>}
          {item.dependencies.length > 0 && (
            <p>
              {data!.manifest.items
                .slice(0, -1)
                .map((i) => i.name)
                .join(" · ")}
            </p>
          )}
          <p>
            {uiText(locale, "配方支持离线像素回放。未包含原生工程源码，不能重新执行原绘图引擎。", "Offline pixel replay. No native drawing source is included for re-rendering.")}
          </p>
          <div className="pf-starter-row">
            <a download className="pf-recipe-btn" href={online ? samples + "/recipes/" + id + ".zip" : base + "/download/" + id}>
              <Icon name="download" />
              {uiText(locale, "下载配方包", "Download recipe")}
            </a>
            {!online && <button type="button" disabled={busy} className="pf-recipe-btn pf-remix" onClick={copy}>
              <Icon name="edit" />
              {uiText(locale, "基于此素材创作", "Remix this asset")}
            </button>}
          </div>
          {!online && <small>
            {uiText(locale, "仅复制为草稿，提交后才会调用你的 Agent。", "Copies a draft. Your Agent runs only after you submit.")}
          </small>}
        </>
      )}
    </details>
  );
}
