"use client";

import { useEffect, useRef, useState } from "react";
import type { ReferencePreview } from "../../../../../src/contracts/reference-derivation";
import type { ReferenceVolume, ReferenceVoxel, ReferenceVoxelResult, ReferenceVoxelState } from "../../../../../src/contracts/reference-voxel";
import { VOXEL_SLOT_BYTES } from "../../../../../src/contracts/voxel";
import { api, ApiError } from "../../../../shared/api-client";
import { VoxelDelivery } from "../../../../shared/assets/voxel-delivery";
import { ReferenceVoxelPreview } from "../../../../shared/assets/voxel-preview";
import { useProjectWorkspace } from "../../project-shell";
import { VoxelEdit } from "./voxel-edit";
import "./reference-voxel.css";

type Result = ReferenceVoxelResult;
type T = (zh: string, en: string) => string;

function issue(error: unknown, t: T) {
  const reason = error instanceof ApiError ? (error.details as { reason?: string } | undefined)?.reason : undefined;
  switch (reason) {
    case "reference_silhouette": return t("请选择有透明背景、至少两种可见颜色的物件。", "Use a transparent background and at least two visible colors.");
    case "reference_disconnected": return t("轮廓断开了。请连接悬空像素或选择单件素材。", "Connect loose pixels or choose one connected object.");
    case "reference_flat": return t("映射后不足 12 层，请换用更高的物件。", "The shape needs at least 12 layers. Choose a taller object.");
    case "reference_volume": return t("无法构成连续体素，请调整厚度或边缘。", "Couldn’t build a connected volume. Adjust its depth or edges.");
  }
  if (error instanceof ApiError && error.message === "capability_missing") {
    return t("本机未启用静态体素。", "Static voxels are disabled on this device.");
  }
  return t("无法确认操作结果，请重新核对版本、文件和使用权限。", "Couldn’t verify the result. Recheck the version, files and permissions.");
}

function request<T>(url: string, body: ReferenceVoxel, signal: AbortSignal) {
  return api<T>(url, {
    method: "POST", headers: { "content-type": "application/json" }, mode: "same-origin", redirect: "error", signal,
    body: JSON.stringify(body),
  });
}

function volumeLabel(value: ReferenceVolume, t: T) {
  return [
    t("网格", "Grid") + " " + value.grid, value.cellPx + " px", t("厚度上限", "Max depth") + " " + value.depth,
    value.finish === "round" ? t("圆润", "Round") : t("切角", "Bevel"),
    value.back === "plain" ? t("背面纯色", "Solid back") : t("沿用正面分色", "Wrap front colors"),
  ].join(" · ");
}

export function ReferenceVoxelStudio({ preview, endpoint, setWorking, refresh }: {
  preview: ReferencePreview; endpoint: string; setWorking: (value: boolean) => void; refresh: () => void;
}) {
  const { projectId, t, locale } = useProjectWorkspace();
  const [volume, configure] = useState<ReferenceVolume>({ grid: 32, cellPx: 64, depth: 12, finish: "round", back: "wrap" });
  const [confirmed, confirm] = useState(false);
  const [rows, update] = useState<Result[]>();
  const [id, select] = useState<string>();
  const [edited, setEdited] = useState<string>();
  const [editing, edit] = useState(false);
  const [ready, allow] = useState(false);
  const [busy, lock] = useState(false);
  const [error, fail] = useState("");
  const pending = useRef<AbortController | null>(null);
  const previous = useRef<{ volume: ReferenceVolume; requestId: string } | null>(null);
  const url = endpoint + "/reference-voxel";
  const { revisionId, sha256 } = preview;
  const current = rows?.find(row => row.artifact.revisionId === id);
  const artifact = current?.artifact;
  const atlas = artifact?.auxiliary?.find(file => file.key === "atlas");
  const model = artifact?.modelFiles?.find(file => file.format === "glb");
  const candidate = current?.status === "candidate";
  const valid = Number.isInteger(volume.depth) && volume.depth >= 4 && volume.depth <= 28;

  useEffect(() => {
    const ctrl = new AbortController(), { signal } = ctrl;
    request<ReferenceVoxelState>(url, { revisionId, sha256, action: "inspect" }, signal).then(result => {
      if (signal.aborted) return;
      if (result.results.some(row => row.projectId !== projectId)) throw Error("project");
      const choices = result.results.filter(row => row.status !== "rejected");
      const latest = edited ? choices.find(row => row.artifact.revisionId === edited) : choices[0];
      if (edited && !latest) throw Error("revision");
      update(choices);
      select(latest?.artifact.revisionId);
      if (latest) configure(latest.volume);
    }).catch(e => { if (!signal.aborted) fail(issue(e, t)); });
    return () => { ctrl.abort(); pending.current?.abort(); };
  }, [url, revisionId, sha256, projectId, edited]);

  function choose(value?: string) {
    select(value); allow(false); confirm(false); fail("");
    const row = rows?.find(row => row.artifact.revisionId === value);
    if (row) configure(row.volume);
  }

  function change(patch: Partial<ReferenceVolume>) {
    configure({ ...volume, ...patch }); confirm(false); fail("");
  }

  async function run(action: "create" | "adopt" | "discard") {
    if (pending.current || !rows) return;
    let body: ReferenceVoxel;
    if (action === "create") {
      if (!confirmed || !valid || current) return;
      if (previous.current?.volume !== volume) previous.current = { volume, requestId: crypto.randomUUID() };
      body = { action, revisionId, sha256, volume, requestId: previous.current.requestId,
        productionMode: "agent", consent: "local-only", maxOutputBytes: VOXEL_SLOT_BYTES };
      confirm(false);
    } else {
      if (!candidate || !artifact || (action === "adopt" && !ready)) return;
      body = { action, revisionId, sha256, resultId: artifact.revisionId };
    }
    const controller = new AbortController(), { signal } = controller;
    pending.current = controller;
    lock(true); setWorking(true); fail("");
    try {
      const result = await request<Result>(url, body, signal);
      if (signal.aborted) return;
      const resultId = result.artifact.revisionId;
      if (result.projectId !== projectId || !resultId ||
        (artifact && (artifact.revisionId !== resultId || artifact.assetId !== result.artifact.assetId)) ||
        result.status !== (action === "adopt" ? "approved" : action === "discard" ? "rejected" : "candidate")) throw Error("result");
      previous.current = null;
      const others = rows.filter(row => row.artifact.revisionId !== resultId);
      update(result.status === "rejected" ? others : [result, ...others]);
      choose(result.status === "rejected" ? undefined : resultId);
    } catch (e) {
      if (!signal.aborted) fail(issue(e, t));
    } finally {
      if (!signal.aborted) { pending.current = null; lock(false); setWorking(false); }
    }
  }

  return <div className="ws-volume">
    <h3>{current ? t("八向核对", "Check all eight views") : t("体素设置", "Voxel settings")}</h3>
    {rows && rows.length > 0 && <select aria-label={t("制作记录", "Results")} value={id ?? ""} disabled={busy}
      onChange={e => choose(e.target.value || undefined)}>
      <option value="">{t("另做一份", "Make another")}</option>
      {rows.map(({ artifact: a, number, status }, i) => <option value={a.revisionId} key={a.revisionId}>
        {i + 1}. {status === "candidate" ? t("候选", "Candidate") : t("已采用", "Approved")} · V{number} · {a.title}
      </option>)}
    </select>}
    {!rows ? !error && <p role="status">{t("正在核对制作记录…", "Checking recent results…")}</p> :
      current && artifact ? <>
        <p>{volumeLabel(current.volume, t)}</p>
        {candidate ? atlas?.sha256 && model?.sha256 ?
          <ReferenceVoxelPreview key={artifact.revisionId} projectId={projectId} assetId={preview.assetId}
            resultId={artifact.revisionId} size={current.volume.cellPx} locale={locale}
            atlasHash={atlas.sha256} glbHash={model.sha256} onAtlasReady={path => allow(!!path)} />
          : <p role="alert">{t("预览文件不完整。", "Preview files are missing.")}</p> :
          <VoxelDelivery mode="preview" projectId={projectId} artifact={artifact} />}
        <p>{t("核对背面、遮挡与薄处。单张图未显示的面由轮廓和配色补全。",
          "Check the back, occluded areas and thin parts. Hidden faces follow the silhouette and colors.")}</p>
        {candidate ? <div className="ws-reference-controls">
          <button type="button" disabled={busy} className="tile" onClick={() => run("discard")}>{t("放弃候选", "Discard candidate")}</button>
          <button type="button" disabled={busy || !ready} className="ws-primary" onClick={() => run("adopt")}>{t("采用体素", "Approve voxel")}</button>
        </div> : <>
          <button type="button" className="ws-primary full" onClick={() => edit(true)}>{t("编辑体素切片", "Edit voxel slices")}</button>
          <VoxelDelivery mode="downloads" projectId={projectId} artifact={artifact} />
          {editing && <VoxelEdit a={artifact} instruction="voxel slices" close={() => edit(false)}
            done={next => { edit(false); update(undefined); choose(); setEdited(next); }} />}
        </>}
        <button type="button" className="tile full" disabled={busy} onClick={() => choose()}>{t("调整后另做一份", "Adjust and make another")}</button>
      </> : <>
        <div className="ws-reference-fields">
          <label>{t("网格", "Grid")}
            <select value={volume.grid} disabled={busy} onChange={e => change({ grid: e.target.value === "32" ? 32 : 48 })}>
              <option value={32}>32</option><option value={48}>48</option>
            </select>
          </label>
          <label>{t("单格预览", "Frame size")}
            <select value={volume.cellPx} disabled={busy} onChange={e => change({ cellPx: e.target.value === "64" ? 64 : 128 })}>
              <option value={64}>64 px</option><option value={128}>128 px</option>
            </select>
          </label>
          <label>{t("边缘", "Edges")}
            <select value={volume.finish} disabled={busy} onChange={e => change({ finish: e.target.value === "round" ? "round" : "bevel" })}>
              <option value="round">{t("圆润", "Round")}</option><option value="bevel">{t("切角", "Bevel")}</option>
            </select>
          </label>
          <label>{t("厚度上限", "Max depth")} · 4–28
            <input type="number" min={4} max={28} step={1} value={volume.depth || ""} disabled={busy}
              aria-invalid={!valid} onChange={e => change({ depth: Number(e.target.value) })} />
          </label>
          <label>{t("背面配色", "Back colors")}
            <select value={volume.back} disabled={busy} onChange={e => change({ back: e.target.value === "plain" ? "plain" : "wrap" })}>
              <option value="wrap">{t("沿用正面分色", "Wrap front colors")}</option>
              <option value="plain">{t("纯色背面（主色）", "Solid back (dominant color)")}</option>
            </select>
          </label>
        </div>
        <p>{t("宽深范围 32 × 32，最多", "32 × 32 footprint, up to")} {volume.grid === 48 ? 40 : 32} {t("层。细部会更薄。", "layers. Narrow parts may be thinner.")}</p>
        <p>{t("按 PNG 像素逐层构建一件静态模型，无骨骼和动画。含 VOX、GLB、八向图、切片和配方，输出上限 4 MiB。",
          "Build one static model layer by layer from PNG pixels. No rig or animation. VOX, GLB, eight views, slices and recipe. Output limit 4 MiB.")}</p>
        <label className="ws-reference-consent">
          <input type="checkbox" checked={confirmed} disabled={busy} onChange={e => confirm(e.target.checked)} />
          {t("确认本次在本机制作，不外发，模型调用和费用均为 0。", "Process this step locally. No data leaves the device. No model calls or charges.")}
        </label>
        <button type="button" className="ws-primary full" disabled={busy || !valid || !confirmed} onClick={() => run("create")}>
          {t("制作体素候选", "Build voxel candidate")}
        </button>
      </>}
    {busy && <p role="status">{current ? t("正在保存决定…", "Saving decision…") : t("正在本机构建…", "Building locally…")}</p>}
    {error && <div role="alert">{error} <button type="button" onClick={refresh}>{t("重新核对", "Check again")}</button></div>}
  </div>;
}
