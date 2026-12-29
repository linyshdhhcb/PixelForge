"use client";

import { useEffect, useRef, useState } from "react";
import { type Prepared, target } from "../../../src/contracts/godot-scene";
import { post, requestApi } from "../../shared/api-client";
import { DeliveryDetails, formatBytes } from "../../shared/assets/delivery-details";
import { WorkspaceIcon as Icon } from "../../shared/ui/workspace-icon";
import { useProjectWorkspace } from "./project-shell";
import { errorCode, Panel } from "./workspace-ui";

type Props = {
  setId?: string;
  onSelect: (id: string) => void;
  onSubmit: (id: string, set: string) => void;
};

export function GodotDelivery(props: Props) {
  const { base } = useProjectWorkspace();
  const refocus = useRef(false);
  function restore(node: HTMLElement | null) {
    if (!node || !refocus.current) return;
    refocus.current = false;
    if (document.activeElement === document.body) node.focus({ preventScroll: true });
  }
  // A changed project or set must not expose the previous plan, even for one render.
  return <SceneDelivery key={JSON.stringify([base, props.setId])} {...props} restore={restore} onSelect={id => {
    refocus.current = true;
    props.onSelect(id);
  }} />;
}

function SceneDelivery({ setId, onSelect, onSubmit, restore }: Props & { restore: (node: HTMLElement | null) => void }) {
  const { base, t, locale } = useProjectWorkspace();
  const pending = useRef<AbortController | null>(null);
  const [plan, setPlan] = useState<Prepared>(),
    [problem, fail] = useState(""),
    [revision, identify] = useState(""),
    [counter, refresh] = useState(0),
    [busy, setBusy] = useState(false);
  useEffect(() => {
    const ctrl = new AbortController();
    setPlan(undefined);
    fail("");
    identify("");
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
        fail(data.details?.reason || data.code || "unavailable");
        if (typeof data.details?.revisionId === "string") identify(data.details.revisionId);
        return;
      }
      if (data.profile !== target || (setId && data.setId !== setId) || !data.versions?.some((v: Prepared["versions"][number]) => v.id === data.setId)) {
        fail("revision_conflict");
        return;
      }
      setPlan(data);
    }
    preview().catch(() => {
      if (!ctrl.signal.aborted) fail("offline");
    });
    return () => {
      ctrl.abort();
      pending.current?.abort();
    };
  }, [base, setId, counter]);
  async function send() {
    if (!plan || problem || pending.current) return;
    const ctrl = new AbortController();
    pending.current = ctrl;
    setBusy(true);
    fail("");
    try {
      const { profile, setId, interaction, digest } = plan;
      const data = await post<{ export: { id: string } }>(
        base + "/exports/scene",
        { profile, setId, interaction, digest },
        "scene-" + digest,
        ctrl.signal,
      );
      if (!ctrl.signal.aborted) onSubmit(data.export.id, setId);
    } catch (e) {
      if (!ctrl.signal.aborted) fail(errorCode(e) || "offline");
    } finally {
      pending.current = null;
      if (!ctrl.signal.aborted) setBusy(false);
    }
  }
  function explanation() {
    switch (problem) {
      case "capability_missing": return t("本机未开启 Godot 场景交付。", "Godot scene export is disabled on this host.");
      case "not_found": case "explicit_candidate_required": case "not_approved":
        return t("请先采用包含地图和四向动作的整套场景。", "Adopt a scene with a map and four-direction animations first.");
      case "revision_conflict": case "changed_references":
        return t("修订已更新，重新核对后再打包。", "The scene changed. Check the revisions again.");
      case "voxel_target_unsupported":
        return t("场景工程不包含体素模型。请到素材详情下载单件体素 ZIP。", "Download 3D models separately as voxel ZIPs from asset details.");
      case "unsupported_scene_kind": case "unsupported_scene_file":
        return t("该素材不支持场景交付。请改选完整场景或下载通用素材包。", "Unsupported scene asset. Choose a complete scene or download a portable package.");
      case "invalid_scene_file": case "unavailable_source":
        return t("源文件或依赖缺失或损坏。请核对素材后再试。", "A source file or dependency is missing or damaged. Check the asset and retry.");
      case "scene_too_large":
        return t("请选择不超过 500 个修订、源文件合计不超过 128 MiB 的场景。", "Choose a scene with up to 500 revisions and 128 MiB of source files.");
      case "offline": return t("连接中断，请重试。", "Connection interrupted. Retry.");
      default: return t("无法验证全部依赖。请检查场景修订、缺件或授权。", "Check scene revisions, missing dependencies and permissions.");
    }
  }
  return (
    <Panel title={t("Godot 可运行工程", "Playable Godot project")} icon="package" id="delivery-output" accent>
      <p>
        {t(
          "使用已采用的整套场景，包含地图、碰撞、角色和可编辑动画。解压后用 Godot 4.3 导入 project.godot，按 F5 运行。",
          "Uses an approved scene with a map, collisions, character and editable animations. Extract the ZIP, import project.godot in Godot 4.3 and press F5.",
        )}
      </p>
      {!plan && !problem && <p role="status">{t("正在核对修订与文件…", "Checking files and revisions…")}</p>}
      {plan && (
        <>
          <label className="pw-field">
            {t("场景版本", "Scene version")}
            <select ref={restore} disabled={busy} value={plan.setId} onChange={(e) => {
              setPlan(undefined);
              fail("");
              onSelect(e.target.value);
            }}>
              {plan.versions.map((v) => (
                <option value={v.id} key={v.id}>
                  V{v.number} · {v.current ? t("交付版", "Release") : t("历史版", "History")}
                </option>
              ))}
            </select>
          </label>
          {!problem && <DeliveryDetails zh={locale === "zh-CN"} rows={[
            { label: t("目标", "Target"), value: plan.profile },
            { label: t("完整修订", "Revisions"), value: String(plan.revisionIds.length) },
            { label: t("其中随包依赖", "Included dependencies"), value: String(plan.dependencies.length) },
            { label: t("源文件", "Source files"), value: plan.files + " · " + formatBytes(plan.bytes, locale === "zh-CN") },
            { label: t("工程入口", "Project files"), value: "project.godot · Main.tscn" },
            { label: t("动画与清单", "Animations and index"), value: "animations/*.tres · scene-manifest.json" },
          ]} note={t("已核对场景和源文件。ZIP 大小以打包结果为准，尚未在 Godot 中导入复核。",
            "Scene and source files checked. ZIP size is available after packaging. Godot import has not been verified.")} />}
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
          <p>{explanation()}</p>
          {revision && <p style={{ overflowWrap: "anywhere" }}>{t("相关修订", "Affected revision")} · {revision}</p>}
          {setId && !plan && <button type="button" className="outline" onClick={() => onSelect("")}>
            {t("回到交付版", "Use release version")}
          </button>}
          <button ref={restore} className="outline" type="button" onClick={() => refresh((n) => n + 1)}>
            {t("重新检查", "Check again")}
          </button>
        </div>
      )}
    </Panel>
  );
}
