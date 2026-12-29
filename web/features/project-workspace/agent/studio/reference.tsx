"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import type {
  ReferenceDerivation, ReferencePose, ReferencePreview, ReferenceResult, ReferenceState,
} from "../../../../../src/contracts/reference-derivation";
import { api, ApiError } from "../../../../shared/api-client";
import { WorkspaceIcon as Icon } from "../../../../shared/ui/workspace-icon";
import { useProjectWorkspace } from "../../project-shell";
import type { Variant } from "../../types";
import type { Artifact } from "./sheet";
import { readReferenceImage, ReferenceImage } from "./reference-image";
import { ReferenceDownload } from "./reference-download";
import type { HeadGuide } from "./reference-image";
import "./reference.css";

const ReferenceVoxelStudio = dynamic(() => import("./reference-voxel").then(module => module.ReferenceVoxelStudio));
type Pin = Pick<ReferencePreview, "assetId" | "revisionId" | "fileId" | "sha256" | "title"> & { width?: number; height?: number };
type Loaded = { preview: ReferencePreview; image: HTMLImageElement; state: ReferenceState | null };
type T = (cn: string, en: string) => string;

function reason(error: unknown, t: T) {
  const details = error instanceof ApiError ? error.details as { reason?: string } | undefined : undefined;
  if (details?.reason === "reference_pose") return t("请核对头高，或换用头顶留白、身体连续的透明站姿图。",
    "Check head height or choose a transparent standing pose with space above the head and no gaps in the body.");
  if (error instanceof ApiError && error.message === "revision_conflict") {
    return t("来源版本已变化，请重新选择。", "The source version changed. Select it again.");
  }
  return t("无法核对文件、版本或使用权限。请刷新检查，或更换参考图。",
    "Couldn’t verify the file, revision or permissions. Refresh or choose another image.");
}

function local<T>(url: string, payload: ReferenceDerivation | { revisionId: string }, signal: AbortSignal) {
  return api<T>(url, {
    method: "POST", headers: { "content-type": "application/json" }, signal, mode: "same-origin", redirect: "error",
    body: JSON.stringify(payload),
  });
}

function directionNames(t: T) {
  return { S: t("正面", "Front"), E: t("向右", "Right"), N: t("背面", "Back"), W: t("向左", "Left") };
}
function handNames(t: T) {
  return { left: t("左手", "Left"), right: t("右手", "Right"), either: t("不限", "Either") };
}
function originName(origin: string, t: T) {
  const names: Record<string, string> = {
    import: t("导入", "Imported"), generation: t("生成", "Generated"), edit: t("编辑", "Edited"),
    composition: t("组合", "Composed"), local_process: t("本机处理", "Processed locally"),
  };
  return names[origin] ?? t("项目素材", "Project asset");
}

export function ReferenceStudio({ source, records, voxel = false }: { source: Artifact; records: Map<string, Variant>; voxel?: boolean }) {
  const { t } = useProjectWorkspace();
  const [open, setOpen] = useState(false);
  const [locked, pin] = useState<Pin>();
  const trigger = useRef<HTMLButtonElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    if (!open) return;
    const node = dialog.current!;
    node.showModal();
    return () => { node.close(); trigger.current?.focus({ preventScroll: true }); };
  }, [open]);
  const title = voxel ? t("制作静态体素", "Make a static voxel model") : t("制作待机动画", "Make idle animation");
  return <>
    <button ref={trigger} className="full tile ws-reference-trigger" type="button" aria-haspopup="dialog" onClick={() => setOpen(true)}>
      <Icon name={voxel ? "package" : "image"} />{title}
    </button>
    {open && <dialog ref={dialog} aria-label={title} className="ws-reference" data-voxel={voxel}
      onKeyDown={event => event.stopPropagation()} onCancel={event => {
        if (event.target === event.currentTarget) { event.preventDefault(); setOpen(false); }
      }}>
      <div className="ws-reference-title">
        <h2>{title}</h2>
        <button type="button" aria-label={t("关闭", "Close")} onClick={() => setOpen(false)}><Icon name="close" /></button>
      </div>
      <ReferenceSession source={source} records={records} locked={locked} pin={pin} voxel={voxel} />
    </dialog>}
  </>;
}

function ReferenceSession({ source, records, locked, pin, voxel }: {
  source: Pin; records: Map<string, Variant>; locked?: Pin; pin: (next?: Pin) => void; voxel: boolean;
}) {
  const { t, base, projectId } = useProjectWorkspace();
  const [selected, select] = useState<Pin | undefined>(locked ?? source);
  const [attempt, retry] = useState(0);
  const [state, setState] = useState<Loaded>();
  const [error, fail] = useState("");
  const [working, setWorking] = useState(false);
  const endpoint = base + "/assets/" + encodeURIComponent(selected?.assetId ?? "");
  const options = new Map<string, Pin>();
  for (const item of records.values()) {
    const a = item.artifact;
    if (item.slot.spec.form === "still" && !item.slot.spec.character && a && !a.modelFiles && !a.preview &&
      (voxel ? a.width >= 2 && a.width <= 1024 && a.height >= 2 && a.height <= 1024 : a.width === 64 && a.height === 64))
      options.set(a.revisionId, a);
  }
  if (selected) options.set(selected.revisionId, selected);
  const change = (next?: Pin, confirmed = false) => {
    setState(undefined); fail(""); select(next);
    pin(confirmed ? next : undefined);
  };
  useEffect(() => {
    if (!selected) return;
    const controller = new AbortController(), { signal } = controller;
    const { revisionId, sha256 } = selected;
    async function check() {
      const preview = await local<ReferencePreview>(endpoint + "/reference-preview", { revisionId }, signal);
      if (preview.projectId !== projectId || preview.assetId !== selected!.assetId || preview.revisionId !== revisionId ||
        preview.fileId !== selected!.fileId || preview.sha256 !== sha256 || preview.width !== (voxel ? selected!.width : 64) ||
        preview.height !== (voxel ? selected!.height : 64)) throw Error("source");
      if (!voxel && (preview.bounds[1] < 1 || preview.bounds[2] < 4 || preview.bounds[3] < 10 || preview.colors.length < 2))
        throw Error("pose");
      const [image, inspection] = await Promise.all([
        readReferenceImage(projectId, preview, signal),
        voxel ? null : local<ReferenceState>(endpoint + "/reference-derivation", { action: "inspect", revisionId, sha256 }, signal),
      ]);
      if (inspection?.results.some(row => row.projectId !== projectId)) throw Error("project");
      if (!signal.aborted) setState({ preview, image, state: inspection });
    }
    check().catch(e => { if (!signal.aborted) fail(e instanceof Error && e.message === "pose"
      ? t("请更换为至少两色的透明站姿图，头顶需留白。", "Choose a transparent pose with at least two colors and space above the head.")
      : reason(e, t)); });
    return () => controller.abort();
  }, [attempt, selected, endpoint, projectId, voxel]);
  const preview = state?.preview;
  const pinned = !!selected && locked?.revisionId === selected.revisionId;
  const refresh = () => { fail(""); setState(undefined); retry(n => n + 1); };
  return <>
    <p>{t("只在本机处理，图片和描述均不外发。不会更改原稿或项目风格。",
      "Processed on this device. No image or text is sent to a model. The original and project style stay unchanged.")}</p>
    <div className="ws-reference-picker">
      <label>{t("更换参考图", "Change reference")}
        <select disabled={working} value={selected?.revisionId ?? ""} onChange={e => change(options.get(e.target.value))}>
          {!selected && <option value="" disabled>{t("请选择", "Select an image")}</option>}
          {[...options.values()].map(a => <option value={a.revisionId} key={a.revisionId}>{a.title}</option>)}
        </select>
      </label>
      <button type="button" className="tile" disabled={!selected || working} onClick={() => change()}>{t("移除", "Remove")}</button>
    </div>
    {!selected ? <p role="status">{voxel ? t("已移除，请选择一件透明背景的静态素材。", "Select one static sprite with transparency.")
      : t("已移除，请从项目中选择 64 × 64 透明站姿图。", "Select a 64 × 64 transparent standing sprite.")}</p>
      : error ? <div role="alert">{error} <button type="button" onClick={refresh}>{t("重试", "Retry")}</button></div>
      : !state || !preview ? <p role="status">{t("正在核对来源与权限…", "Checking the source and permissions…")}</p>
      : <div className="ws-reference-columns">
        {pinned && state.state ? <Production state={state.state} preview={preview} image={state.image} endpoint={endpoint}
          setWorking={setWorking} refresh={refresh} proceed={result => change(result, true)} /> : <>
          <SourcePreview preview={preview} image={state.image} voxel={voxel} />
          {pinned ?
          <ReferenceVoxelStudio preview={preview} endpoint={endpoint} setWorking={setWorking} refresh={refresh} /> :
          <div className="ws-reference-lock">
            {voxel ? <>
              <h3>{t("核对物件正面", "Check the front view")}</h3>
              <p>{t("选择有权使用的单件素材，背景透明，主体至少两色且像素边缘相连。原图朝向为正面 +Z。",
                "Choose a single object you have rights to. Use a transparent background and at least two colors with connected pixels. The image faces +Z.")}</p>
              <p>{t("本机按轮廓逐层构建，背面需自行核对。仅限静态模型，无骨骼、无动画。",
                "Build layers locally from the silhouette. Check the back yourself. The model is static, with no rig or animation.")}</p>
            </> : <>
            <h3>{t("1 / 3　选择角色", "1 / 3　Choose a character")}</h3>
            <p>{t("请选择有权使用的单个角色。背景需透明，头顶留白，头部与躯干相连。",
              "Use a single character you have rights to. Check for a transparent background, space above the head and a connected body.")}</p>
            <p>{t("接下来标出下巴位置，确认角色后即可制作 4 帧呼吸动画。",
              "Next, mark the chin and confirm the character to make a 4-frame breathing loop.")}</p>
            </>}
            <button type="button" className="ws-primary full" onClick={() => pin(selected)}>{t("锁定参考图", "Lock reference")}</button>
          </div>}
        </>}
      </div>}
  </>;
}

function SourcePreview({ preview, image, voxel = false, guide }: {
  preview: ReferencePreview; image: HTMLImageElement; voxel?: boolean; guide?: HeadGuide;
}) {
  const { t } = useProjectWorkspace();
  return <div>
    <div>
      <h3>{preview.title} · V{preview.number}</h3>
      <p>{originName(preview.origin, t)} · {preview.width} × {preview.height} px · PNG{voxel && t(" · 正面 +Z", " · Front +Z")}</p>
    </div>
    <div>
    <ReferenceImage image={image} title={preview.title} guide={guide} />
    {!guide && <><div className="ws-reference-palette" aria-label={t("原图主色", "Source colors")}>
      {preview.colors.slice(0, 12).map(color => <span key={color} title={color} style={{ backgroundColor: color }} />)}
    </div>
    <p>{t("可见高度", "Visible height")} {preview.bounds[3]} px · {voxel ? t("底边", "Base") : t("脚底基线", "Baseline")} Y={preview.bounds[1] + preview.bounds[3] - 1}</p></>}
    </div>
  </div>;
}

function Production({ state, preview, image, endpoint, setWorking, refresh, proceed }: {
  image: HTMLImageElement;
  state: ReferenceState; preview: ReferencePreview; endpoint: string; setWorking: (value: boolean) => void; refresh: () => void; proceed: (item: ReferenceResult) => void;
}) {
  const { t, projectId } = useProjectWorkspace();
  const [results, update] = useState(() => state.results.filter(row => row.status !== "rejected"));
  const [id, select] = useState<string | undefined>(() => (results.find(row => row.status === "candidate") ?? results[0])?.revisionId);
  const [direction, face] = useState("");
  const [hand, handedness] = useState("either");
  const max = Math.min(56, preview.bounds[3] - 8);
  const suggested = Math.min(max, Math.round(preview.bounds[3] * 0.42));
  const [height, headHeight] = useState(String(suggested));
  const [mark, feature] = useState("");
  const [confirmed, confirm] = useState(false);
  const [busy, lock] = useState(false);
  const [issue, fail] = useState("");
  const [loaded, show] = useState<{ id: string; image: HTMLImageElement }>();
  const pending = useRef<AbortController | null>(null);
  const previous = useRef<{ input: string; requestId: string } | null>(null);
  const selected = results.find(row => row.revisionId === id);
  const resultImage = selected && loaded?.id === selected.revisionId ? loaded.image : undefined;
  const valid = !!direction && !!hand && Number.isInteger(+height) && +height >= 2 && +height <= max && !!mark.trim();
  const source = { revisionId: preview.revisionId, sha256: preview.sha256 };
  const action = state.pose ? "idle" : "design";
  useEffect(() => () => pending.current?.abort(), []);
  useEffect(() => {
    if (!selected) return;
    const controller = new AbortController(), { signal } = controller;
    readReferenceImage(projectId, selected, signal).then(
      image => { if (!signal.aborted) show({ image, id: selected.revisionId }); },
      error => { if (!signal.aborted) fail(reason(error, t)); },
    );
    return () => controller.abort();
  }, [projectId, selected]);

  async function run(kind: "design" | "idle" | "adopt" | "discard") {
    if (pending.current) return;
    let payload: ReferenceDerivation;
    if (kind === "adopt" || kind === "discard") {
      if (!selected || selected.status !== "candidate" || !resultImage) return;
      payload = { ...source, action: kind, resultId: selected.revisionId };
    } else {
      if (!confirmed || kind !== action || (kind === "design" && !valid)) return;
      const pose = { direction, handedness: hand, headHeight: +height, feature: mark.trim() } as ReferencePose;
      const input = JSON.stringify([kind, kind === "design" ? pose : null]);
      if (previous.current?.input !== input) previous.current = { input, requestId: crypto.randomUUID() };
      const consent = { ...source, consent: "local-only" as const, requestId: previous.current.requestId };
      payload = kind === "idle" ? { ...consent, action: kind } : { ...consent, action: kind, pose };
      confirm(false);
    }
    const controller = new AbortController(), { signal } = controller;
    pending.current = controller;
    setWorking(true); lock(true); fail("");
    try {
      const result = await local<ReferenceResult>(endpoint + "/reference-derivation", payload, signal);
      if (signal.aborted) return;
      if (result.projectId !== projectId || result.mode !== action ||
        result.status !== (kind === "adopt" ? "approved" : kind === "discard" ? "rejected" : "candidate") ||
        (selected && result.revisionId !== selected.revisionId)) throw Error("result");
      previous.current = null;
      if (result.mode === "design" && result.status === "approved") { proceed(result); return; }
      const others = results.filter(row => row.revisionId !== result.revisionId);
      update(result.status === "rejected" ? others : [result, ...others]);
      select(result.status === "rejected" ? undefined : result.revisionId);
    } catch (e) {
      if (!signal.aborted) fail(reason(e, t));
    } finally {
      if (!signal.aborted) { pending.current = null; lock(false); setWorking(false); }
    }
  }
  const pose = selected?.pose ?? state.pose;
  const candidate = selected?.status === "candidate";
  const guide = !selected && !state.pose ? {
    top: preview.bounds[1], max, value: Math.min(max, Math.max(2, +height || suggested)), busy,
    change(next: number) { headHeight(String(next)); confirm(false); },
  } : undefined;
  return <>
  <SourcePreview preview={preview} image={image} guide={guide} />
  <div className={selected ? "ws-reference-result" : undefined}>
    <div>
    <h3>{action === "design" ? t("2 / 3　确认角色", "2 / 3　Check the character") : t("3 / 3　呼吸待机", "3 / 3　Idle breathing")}</h3>
    {results.length > 0 && <select aria-label={t("制作记录", "Results")} value={id ?? ""} disabled={busy}
      onChange={e => { select(e.target.value || undefined); fail(""); confirm(false); }}>
      <option value="">{t("另做一份", "Make another")}</option>
      {results.map((row, i) => <option key={row.revisionId} value={row.revisionId}>
        {i + 1}. {row.title} · V{row.number} · {row.status === "candidate" ? t("候选", "Candidate") : t("已采用", "Approved")}
      </option>)}
    </select>}
    </div>
    <div>
    {selected && (resultImage ? <ReferenceImage key={selected.revisionId} image={resultImage} title={selected.title}
      durations={selected.mode === "idle" ? selected.durations : undefined} /> : !issue && <p role="status">{t("正在核对结果…", "Checking the result…")}</p>)}
    {pose ? <p>{directionNames(t)[pose.direction]} · {handNames(t)[pose.handedness]} · {t("头高", "Head")} {pose.headHeight} px · {pose.feature}</p> :
      <div className="ws-reference-fields" onChange={() => confirm(false)}>
        <label>{t("角色朝向", "Facing")}
          <select disabled={busy} value={direction} onChange={e => face(e.target.value)}>
            <option value="" disabled>{t("请选择", "Select")}</option>
            {Object.entries(directionNames(t)).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
          </select>
        </label>
        <label>{t("惯用手", "Dominant hand")}
          <select disabled={busy} value={hand} onChange={e => handedness(e.target.value)}>
            <option value="" disabled>{t("请选择", "Select")}</option>
            {Object.entries(handNames(t)).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
          </select>
        </label>
        <label>{t("头部高度", "Head height")} · 2–{max} px
          <input type="number" min={2} max={max} step={1} disabled={busy} value={height} onChange={e => headHeight(e.target.value)} />
        </label>
        <label>{t("标志物", "Identifying feature")}
          <input disabled={busy} maxLength={80} value={mark} onChange={e => feature(e.target.value)} placeholder={t("例如，左肩红披风", "E.g. red cape on left shoulder")} />
        </label>
      </div>}
    {selected ? <>
      {selected.mode === "idle" && <p>{t("四帧循环", "4-frame loop")} · {selected.durations.reduce((sum, ms) => sum + ms, 0)} ms</p>}
      {candidate ? <div className="ws-reference-controls">
        <button type="button" disabled={busy || !resultImage} className="tile" onClick={() => run("discard")}>{t("放弃候选", "Discard candidate")}</button>
        <button type="button" disabled={busy || !resultImage} className="ws-primary" onClick={() => run("adopt")}>
          {selected.mode === "design" ? t("采用设计", "Approve design") : t("采用待机", "Approve idle")}
        </button>
      </div> : selected.mode === "design" ?
        <button type="button" disabled={!resultImage} className="ws-primary full" onClick={() => proceed(selected)}>{t("从此设计继续", "Use this design")}</button> :
        resultImage && <>
          <p role="status">{t("待机已采用，已保存到资产库。", "Idle animation approved and saved to your library.")}</p>
          <ReferenceDownload key={selected.revisionId} result={selected} />
        </>}
    </> : <>
      <p>{state.pose ? t("仅制作当前方向的 4 帧待机，输出 256 × 64 PNG。", "One direction, 4 idle frames in a 256 × 64 PNG.") :
        t("确认朝向和标志物，预览会保留原图像素。", "Check the facing direction and feature. The preview keeps the original pixels.")}</p>
      <label className="ws-reference-consent">
        <input type="checkbox" checked={confirmed} disabled={busy} onChange={e => confirm(e.target.checked)} />
        {t("确认本次仅在本机制作，不调用模型，不收费。", "Run this step locally, without model calls or charges.")}
      </label>
      <button type="button" className="ws-primary full" disabled={!confirmed || busy || (!state.pose && !valid)} onClick={() => run(action)}>
        {state.pose ? t("制作待机候选", "Create idle candidate") : t("创建设计候选", "Create design candidate")}
      </button>
    </>}
    {issue && <div role="alert">{issue} <button type="button" onClick={refresh}>{t("重新核对", "Check again")}</button></div>}
    </div>
  </div>
  </>;
}
