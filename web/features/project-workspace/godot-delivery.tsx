"use client";

import { useEffect, useState } from "react";
import { type Prepared, target } from "../../../src/contracts/godot-scene";
import { post, requestApi } from "../../shared/api-client";
import { WorkspaceIcon as Icon } from "../../shared/ui/workspace-icon";
import { useProjectWorkspace } from "./project-shell";
import { errorCode, Panel } from "./workspace-ui";

export function GodotDelivery({
  setId,
  onSelect,
  onSubmit,
}: {
  setId?: string;
  onSelect: (id: string) => void;
  onSubmit: (id: string, set: string) => void;
}) {
  const { base, t } = useProjectWorkspace();
  const [plan, setPlan] = useState<Prepared>(),
    [problem, fail] = useState(""),
    [counter, refresh] = useState(0),
    [busy, setBusy] = useState(false);
  useEffect(() => {
    const ctrl = new AbortController();
    setPlan(undefined);
    fail("");
    async function preview() {
      const resp = await requestApi(base + "/exports/scene-preview", {
        method: "POST",
        signal: ctrl.signal,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ profile: target, setId }),
      });
      const data = await resp.json();
      if (ctrl.signal.aborted) return;
      if (!resp.ok) {
        fail([data.code, data.details?.reason, data.details?.revisionId].filter(Boolean).join(" · ") || "unavailable");
        return;
      }
      setPlan(data);
    }
    preview().catch(() => {
      if (!ctrl.signal.aborted) fail("offline");
    });
    return () => ctrl.abort();
  }, [base, setId, counter]);
  async function send() {
    if (!plan || busy) return;
    setBusy(true);
    fail("");
    try {
      const { profile, setId, interaction, digest } = plan;
      const data = await post<{ export: { id: string } }>(
        base + "/exports/scene",
        { profile, setId, interaction, digest },
        "scene-" + digest,
      );
      onSubmit(data.export.id, setId);
    } catch (e) {
      fail(errorCode(e) || "offline");
    } finally {
      setBusy(false);
    }
  }
  return (
    <Panel title={t("Godot 可运行工程", "Playable Godot project")} icon="package" id="delivery-output" accent>
      <p>
        {t(
          "导出整套地图、碰撞、角色和可编辑动画。解压后用 Godot 4.3 导入 project.godot，按 F5 运行。",
          "Includes the map, collisions, character and editable animations. Import project.godot in Godot 4.3 and press F5.",
        )}
      </p>
      {!plan && !problem && <p role="status">{t("正在核对修订与文件…", "Checking files and revisions…")}</p>}
      {plan && (
        <>
          <label className="pw-field">
            {t("场景版本", "Scene version")}
            <select disabled={busy} value={plan.setId} onChange={(e) => onSelect(e.target.value)}>
              {plan.versions.map((v) => (
                <option value={v.id} key={v.id}>
                  V{v.number} · {v.current ? t("交付版", "Release") : t("历史版", "History")}
                </option>
              ))}
            </select>
          </label>
          <dl className="pw-facts">
            <div>
              <dt>{t("目标", "Target")}</dt>
              <dd>{plan.profile}</dd>
            </div>
            <div>
              <dt>{t("完整修订", "Revisions")}</dt>
              <dd>{plan.revisionIds.length}</dd>
            </div>
            <div>
              <dt>{t("随包依赖", "Included dependencies")}</dt>
              <dd>{plan.dependencies.length}</dd>
            </div>
            <div>
              <dt>{t("源文件", "Source files")}</dt>
              <dd>{plan.files}</dd>
            </div>
          </dl>
          <details>
            <summary>{t("版本与依赖清单", "Version and dependencies")}</summary>
            <pre className="pw-code">
              {JSON.stringify(
                {
                  converter: plan.converter,
                  snapshot: plan.snapshot,
                  revisions: plan.revisionIds,
                  dependencies: plan.dependencies,
                },
                null,
                2,
              )}
            </pre>
          </details>
          {!problem && (
            <button type="button" className="primary" disabled={busy} onClick={send}>
              <Icon name="package" />
              {busy ? t("正在提交…", "Submitting…") : t("打包 Godot 工程", "Build Godot project")}
            </button>
          )}
        </>
      )}
      {problem && (
        <div className="pw-callout" role="alert">
          <p>
            {problem.startsWith("capability_missing")
              ? t("本机未开启 Godot 场景交付。", "Godot scene export is disabled on this host.")
              : problem.startsWith("not_found")
                ? t(
                    "请先采用包含地图和四向动作的整套场景。",
                    "Adopt a scene with a map and four-direction animations first.",
                  )
                : problem.startsWith("revision_conflict")
                  ? t("修订已更新，重新核对后再打包。", "The scene changed. Check the revisions again.")
                  : problem === "offline"
                    ? t("连接中断，请重试。", "Connection interrupted. Retry.")
                    : t("无法验证全部依赖。请检查修订、缺件或授权。", "Check dependencies, revisions and permissions.")}
          </p>
          <code>{problem}</code>
          <button className="outline" type="button" onClick={() => refresh((n) => n + 1)}>
            {t("重新检查", "Check again")}
          </button>
        </div>
      )}
    </Panel>
  );
}
