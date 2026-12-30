"use client";
import { formatMessage } from "../../shared/i18n/locale";

import Link from "next/link";
import { GodotDelivery } from "./godot-delivery";
import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import { DeliveryProblems, matchesPreview, PackageDetails, selectionKey, type AssetPlan, type DeliveryPreview } from "./delivery-preflight";
import type { SlotOutput } from "../../../src/contracts/asset-plan";
import { AssetCheckbox } from "./scope/asset-plan-panel";
import { studioCopy } from "../../shared/copy/studio-copy";
import { ImageDownloads } from "../../shared/assets/image-downloads";
import { SourceDownload } from "../../shared/assets/source-download";
import { VoxelCoverWarning, VoxelDelivery } from "../../shared/assets/voxel-delivery";
import { api, post } from "../../shared/api-client";
import { WorkspaceIcon as Icon } from "../../shared/ui/workspace-icon";
import { preferredPreview } from "./review/preview-selection";
import { media, useProjectWorkspace } from "./project-shell";
import { Empty, errorCode, FrameStrip, NextAction, Notice, PageHeading, Panel, profileIcon, profileLabel, scopeQuery, State, Thumb, useProjectQuery, useRemote } from "./workspace-ui";

type ExportView = {
  report?: { warnings?: string[] } | null;
  id: string; profile?: string; sceneSet?: string; state: string; createdAt: string; fileName: string | null; bytes: number | null; zipSha256: string | null;
  revisionIds: string[]; jobId: string | null; error: unknown; downloadAvailable?: boolean;
};
function VerifiedArchive({archive,url}:{archive:ExportView;url:string}) {
  const {t}=useProjectWorkspace();
  const [state,setState]=useState<"idle"|"checking"|"failed">("idle");
  const transfer=useRef<AbortController|null>(null);
  useLayoutEffect(()=>()=>transfer.current?.abort(),[url]);
  async function save(){
    if(transfer.current)return;
    const controller=new AbortController();
    transfer.current=controller;
    setState("checking");
    try{
      const response=await fetch(url,{headers:{Accept:"application/octet-stream"},cache:"no-store",signal:controller.signal,mode:"same-origin",redirect:"error"});
      if(response.status!==200)throw Error("download");
      const bytes=await response.arrayBuffer();
      if(!bytes.byteLength||bytes.byteLength!==archive.bytes)throw Error("size");
      const hash=new Uint8Array(await crypto.subtle.digest("SHA-256",bytes));
      if(Array.from(hash,n=>n.toString(16).padStart(2,"0")).join("")!==archive.zipSha256)throw Error("checksum");
      controller.signal.throwIfAborted();
      const a=document.createElement("a");
      a.href=URL.createObjectURL(new Blob([bytes],{type:"application/zip"}));
      a.download=archive.fileName||"PixelForge.zip";
      document.body.append(a);
      a.click();
      a.remove();
      setTimeout(()=>URL.revokeObjectURL(a.href),60000);
      setState("idle");
    }catch{if(!controller.signal.aborted)setState("failed")}
    finally{if(transfer.current===controller)transfer.current=null}
  }
  return <><button className="primary" disabled={state==="checking"} onClick={save}>
    <Icon name="download"/>{state==="checking"?t("校验中…","Verifying…"):t("下载 ZIP","Download ZIP")}</button>
    {state==="failed"&&<p role="alert">{t("未能获取完整文件，请重试下载。","Incomplete download. Please retry.")}</p>}</>;
}

export function Delivery() {
  const { t, locale, base, summary, projectId, offline, date, localTools } = useProjectWorkspace();
  const { query, replace } = useProjectQuery();
  const native = query.get("format") === "godot-scene-v1";
  const godot = localTools && query.get("format") === "godot-v1";
  const linked = query.get("revisionId");
  const exportId = query.get("exportId");
  const [excluded, setExcluded] = useState<Set<string>>(new Set());
  const [selectAll, setSelectAll] = useState(false);
  const [preflight, setPreflight] = useState<DeliveryPreview>();
  const [problem, setProblem] = useState("");
  const [assetPlan, setAssetPlan] = useState<AssetPlan>();
  const request = useRef<AbortController | null>(null);
  const [phase, setPhase] = useState<"preview" | "submit">();
  const busy = !!phase;
  const locked = phase === "submit";
  const [version, setVersion] = useState(0);
  const [entry, setEntry] = useState<string>();
  const [expandedGroups, setExpandedGroups] = useState<Set<string>>(new Set());
  const { data: history } = useRemote<{ exports: ExportView[] }>(base + "/exports", version);
  const formId = "delivery-range";
  const available = (summary?.variants ?? []).filter(item => item.artifact && item.status === "passed") as
    (NonNullable<typeof summary>["variants"][number] & { artifact: SlotOutput })[];
  const unique = [...new Map(available.map(item => [item.artifact.revisionId, item])).values()];
  const chosen = unique.filter(item => !excluded.has(item.artifact.revisionId) && (!linked || selectAll || linked === item.artifact.revisionId));
  const grouped = new Map<string, typeof unique>();
  for (const item of unique) {
    const profile = item.slot.spec.profile;
    const variants = grouped.get(profile);
    if (variants) variants.push(item);
    else grouped.set(profile, [item]);
  }
  const revisionIds = chosen.map(item => item.artifact.revisionId);
  const selectedRevisions = new Set(revisionIds);
  const selected = chosen.find(item => item.artifact.revisionId === entry) ?? preferredPreview(chosen);
  const queryScope = scopeQuery(summary);
  const selectedAnimation = selected?.artifact.preview?.kind === "animation" ? selected.artifact.preview : null;
  const includesVoxel = chosen.some(item => item.slot.spec.production === "voxel-static" || item.artifact.modelFiles);
  const previewQuery = selected ? new URLSearchParams([...queryScope,
    ["assetId", selected.artifact.assetId], ["revisionId", selected.artifact.revisionId]]) : undefined;
  const pending = summary?.variants.filter(item => item.status === "pending" || item.hasCandidate) ?? [];
  const generating = summary?.variants.filter(item => item.status === "running" || item.status === "queued") ?? [];
  const blocked = summary?.variants.filter(item => item.status === "failed" || item.status === "blocked" || item.status === "needs_attention") ?? [];
  const excludedLinks = Boolean(linked && !unique.some(item => item.artifact.revisionId === linked));
  const sizes = new Intl.NumberFormat(locale, { maximumFractionDigits: 1 });
  const fmt = (size: number) => size < 1024 ? sizes.format(size) + " B" : sizes.format(size / 1024) + " KiB";

  const selection = selectionKey(revisionIds);
  // A history entry or a single partition can cover fewer revisions than the selection.
  // Close it synchronously on a scope change, before the router removes its URL.
  const scope = JSON.stringify([base, query.get("format"), query.get("sceneSet"), linked, native ? null : selection]);
  const [opened, setOpened] = useState<{ id: string; scope: string }>();
  const [submittedPackage, setSubmittedPackage] = useState<{ id: string; scope: string }>();
  const historical = query.get("exportView") === "history";
  const incoming = !historical && submittedPackage?.id === exportId ? submittedPackage : undefined;
  const binding = incoming ?? opened;
  const archive = binding && binding.id === exportId && binding.scope !== scope ? null : exportId;
  const clearArchive = useEffectEvent(() => replace({ exportId: null, exportView: null }));
  const loaded = Boolean(summary) || native;
  useLayoutEffect(() => {
    // The user can change the selection while Next is still navigating to a newly built ZIP.
    if (incoming) setOpened(incoming);
    if (!exportId) setOpened(undefined);
    else if (!archive) clearArchive();
    else if (!incoming && loaded && opened?.id !== exportId) setOpened({ id: exportId, scope });
  }, [exportId, archive, scope, opened, loaded, incoming]);
  const { data: packageResult, error: packageError } = useRemote<{ export: ExportView }>(archive ? base + "/exports/" + archive : null, version, archive ? 2400 : 0);
  const result = packageResult?.export;
  const unavailable = result?.state === "ready" && result.downloadAvailable === false;
  useEffect(() => {
    if (!incoming) return;
    if (archive) document.getElementById("package-status")?.scrollIntoView({ block: "center" });
    setSubmittedPackage(undefined);
  }, [incoming, archive]);
  const limit = godot ? 500 : 2000;
  const canPreview = !offline && !busy && revisionIds.length > 0 && revisionIds.length <= limit;
  const names = new Map(chosen.map(item => [item.artifact.revisionId, item.slot.spec.name]));
  const issues = (godot ? assetPlan : preflight)?.problems ?? [];
  function clearPlan() { setAssetPlan(undefined); setPreflight(undefined); }
  function cancel() {
    request.current?.abort();
    request.current = null;
  }
  useLayoutEffect(() => {
    clearPlan(); setPhase(undefined); setProblem("");
    return cancel;
  }, [base, native, godot, selection, linked, archive, offline]);

  function target(format: string | null) {
    cancel(); clearPlan(); setPhase(undefined); setProblem("");
    replace({ format, sceneSet: null, exportId: null, exportView: null });
  }

  function toggle(ids: string[], checked: boolean) {
    setSelectAll(true);
    setExcluded(previous => {
      const active = linked && !selectAll ? new Set(unique.filter(item => item.artifact.revisionId !== linked).map(item => item.artifact.revisionId)) : new Set(previous);
      for (const id of ids) { if (checked) active.delete(id); else active.add(id); }
      return active;
    });
    clearPlan();
  }

  async function run(action: (signal: AbortSignal) => Promise<void>, preview = false) {
    if (request.current || offline) return;
    const controller = new AbortController();
    request.current = controller;
    setPhase(preview ? "preview" : "submit"); setProblem("");
    try { await action(controller.signal); }
    catch (error) {
      if (!controller.signal.aborted) {
        setProblem(errorCode(error));
        if (errorCode(error) === "revision_conflict") clearPlan();
      }
    } finally {
      if (request.current === controller) { request.current = null; setPhase(undefined); }
    }
  }

  function submitted(id: string) {
    replace({ exportId: id, exportView: null });
    setVersion(value => value + 1);
    clearPlan();
    setSubmittedPackage({ id, scope });
  }

  async function build(plan: DeliveryPreview, index: number, signal: AbortSignal) {
    if (godot || native || !plan.digest || plan.problems.length || !plan.partitions[index] ||
      !matchesPreview(plan, projectId, selection)) return;
    setPhase("submit");
    const result = await post<{ export: ExportView }>(base + "/exports/confirm", {
      revisionIds: plan.revisionIds, digest: plan.digest, partition: index,
    }, undefined, signal);
    if (!signal.aborted) submitted(result.export.id);
  }

  function preview(alsoBuild: boolean) {
    if (!canPreview || request.current) return;
    clearPlan();
    void run(async signal => {
      if (godot) {
        const plan = await post<AssetPlan>(base + "/exports/godot-preview",
          { profile: "godot-v1", revisionIds }, undefined, signal);
        if (signal.aborted) return;
        if (selectionKey(plan.revisionIds) !== selection) { setProblem("revision_conflict"); return; }
        setAssetPlan(plan);
        return;
      }
      const plan = await post<DeliveryPreview>(base + "/exports/preview", { revisionIds }, undefined, signal);
      if (signal.aborted) return;
      if (!matchesPreview(plan, projectId, selection)) { setProblem("revision_conflict"); return; }
      if (alsoBuild && plan.digest && plan.partitions.length === 1 &&
        (includesVoxel || !plan.partitions[0]?.warnings?.includes("voxel_cover_only"))) await build(plan, 0, signal);
      else setPreflight(plan);
    }, true);
  }

  function buildAssets() {
    if (!godot || !assetPlan || assetPlan.problems.length || selectionKey(assetPlan.revisionIds) !== selection) return;
    void run(async signal => {
      const result = await api<{ export: ExportView }>(base + "/exports", {
        method: "POST", signal, headers: { "content-type": "application/json", "x-pixelforge-selection": "active" },
        body: JSON.stringify({ profile: "godot-v1", revisionIds: assetPlan.revisionIds }),
      });
      if (!signal.aborted) submitted(result.export.id);
    });
  }

  return <>
    <PageHeading icon="package" title={t("项目交付", "Project delivery")} actions={unique.length > 0 &&
      <a className="primary pw-mobile-output" href="#delivery-output"><Icon name="download" />{t("查看下载选项", "View download options")}</a>}>
      {t("核对采用的修订和依赖，下载素材单文件或完整资源包。", "Verify approved revisions and dependencies, then download individual files or a package.")}
    </PageHeading>
    <div className="pw-segments" role="group" aria-label={t("交付目标","Delivery target")}>
      <button type="button" aria-pressed={!native && !godot} onClick={() => target(null)}><Icon name="package"/>{t("通用素材包","Portable assets")}</button>
      {localTools && <button type="button" aria-pressed={godot} onClick={() => target("godot-v1")}><Icon name="layers"/>{t("Godot 角色与物件","Godot characters and items")}</button>}
      <button type="button" aria-pressed={native} onClick={() => target("godot-scene-v1")}><Icon name="play"/>{t("Godot 可运行工程","Playable Godot project")}</button>
    </div>
    {native ? <GodotDelivery setId={query.get("sceneSet") ?? undefined} onSelect={sceneSet => replace({sceneSet,exportId:null,exportView:null})}
      onSubmit={(exportId,sceneSet) => { replace({exportId,sceneSet,exportView:null}); setVersion(n=>n+1); }} /> : <>
    {excludedLinks && <p className="pw-notice" role="alert">{t("链接中的修订不在当前可交付范围内。", "The linked revision is outside the current deliverable selection.")}</p>}
    <div className="pw-split pw-delivery-grid">
      <div className="pw-delivery-gallery">
        <Panel title={t("资产包预览", "Package preview")} icon="image" className="pw-package-preview"
        description={t("选中素材查看单文件与动画下载。", "Select an asset to see its file and animation downloads.")}>
        {chosen.length ? <div className="pw-preview-groups">{[...grouped].map(([profile, all]) => {
          const variants = all.filter(item => selectedRevisions.has(item.artifact.revisionId));
          if (!variants.length) return null;
          const featured = preferredPreview(variants)!;
          const ordered = [featured, ...variants.filter(item => item !== featured)];
          const expanded = expandedGroups.has(profile);
          return <section className="pw-package-card" data-profile={profile} key={profile}><h3><span><Icon name={profileIcon(profile)} />{profileLabel(profile, t)}</span>
            <span className="pw-state pw-version-badge">{variants.length} {t("个变体", "variants")}</span></h3>
            <div className="pw-package-variants">{(expanded ? ordered : ordered.slice(0, 8)).map(item => {
              const { name, variant } = item.slot.spec;
              const label = name === variant.label ? name : name + " · " + variant.label;
              const animation = item.artifact.preview?.kind === "animation" ? item.artifact.preview : null;
              return <button className="pw-package-variant" key={item.id} type="button" aria-pressed={selected?.id === item.id}
                onClick={() => setEntry(item.artifact.revisionId)}>
                <span className="pw-package-sample" aria-hidden="true">{animation
                  ? <FrameStrip artifact={item.artifact} count={3} sampleAcrossClip /> : <Thumb fileId={item.artifact.fileId} />}</span>
                <strong>{label}</strong>
                {animation && <small>{animation.frames.length} {t("帧", "frames")}</small>}
              </button>;
            })}</div>
            {ordered.length > 8 && <button className="outline pw-show-variants" type="button" aria-expanded={expanded} onClick={() => setExpandedGroups(groups => {
              const next = new Set(groups);
              if (next.has(profile)) next.delete(profile);
              else next.add(profile);
              return next;
            })}>{expanded ? t("收起变体", "Show fewer variants") : formatMessage(t("查看全部 {0} 个变体", "Show all {0} variants"), ordered.length)}</button>}
          </section>;
        })}</div> : <Empty image="delivery-empty" message={summary ? t("选择已通过的素材后即可预检打包。", "Select approved assets to prepare a package.") :
          offline ? t("交付数据暂不可用。", "Delivery data unavailable.") : t("正在读取交付信息…", "Loading delivery…")}>
          {summary && !unique.length && <NextAction section="review" query={queryScope}>{t("返回验收", "Back to review")}</NextAction>}
        </Empty>}
        </Panel>
        {unique.length > 0 && <Panel title={t("交付范围", "Delivery scope")} icon="list-check" className="pw-delivery-scope" aside={<div className="pw-actions">
        <button type="button" className="outline" disabled={locked || chosen.length === unique.length}
          onClick={() => { setSelectAll(true); setExcluded(new Set()); clearPlan(); }}>{t("全选可交付项", "Select all deliverables")}</button>
        <button type="button" className="outline" disabled={locked || !chosen.length}
          onClick={() => toggle(unique.map(item => item.artifact.revisionId), false)}>{t("清空选择", "Clear selection")}</button>
      </div>}>
          {[...grouped].map(([profile, variants]) => {
            const groupIds = variants.map(item => item.artifact.revisionId);
            const count = groupIds.filter(id => selectedRevisions.has(id)).length;
            return <div className="pw-delivery-item" data-profile={profile} key={profile}>
              <div className="pw-delivery-checkbox"><AssetCheckbox label={t("选择领域 ", "Select domain ") + profileLabel(profile, t)}
                selected={count === variants.length} partial={count > 0 && count < variants.length} disabled={locked}
                onChange={checked => toggle(groupIds, checked)} /></div>
              <details className="pw-unit">
              <summary><Icon name={profileIcon(profile)} /><strong className="pw-fill">{profileLabel(profile, t)}</strong>
                <span>{count} / {variants.length}</span></summary>
              <div className="pw-unit-body">
                {variants.map(item => <div className="pw-row" key={item.id}>
                  <label className="pw-check pw-fill"><input type="checkbox" form={formId} name="revision"
                    disabled={locked} checked={selectedRevisions.has(item.artifact.revisionId)} onChange={event => toggle([item.artifact.revisionId], event.target.checked)} />
                    <Thumb fileId={item.artifact.fileId} /><span>{item.slot.spec.name} · {item.slot.spec.variant.label}</span></label>
                  <button type="button" className="outline" disabled={!selectedRevisions.has(item.artifact.revisionId)}
                    aria-pressed={selected?.id === item.id} onClick={() => setEntry(item.artifact.revisionId)}>
                    {t("文件", "Files")}</button>
                </div>)}
              </div>
            </details></div>;
          })}
      </Panel>}
      </div>
      {unique.length > 0 && <Panel title={t("输出配置", "Output settings")} icon="settings" id="delivery-output" className="pw-output-rail">
        <form className="pw-form" id={formId} onSubmit={event => {
          event.preventDefault();
          preview(false);
        }}>
          <div className="pw-export-selection" aria-live="polite"><Icon name="package" /><strong>{revisionIds.length}</strong><span>{t("个修订已选", "revisions selected")}</span><small>{godot ? "godot-v1" : "portable-v1"} ZIP</small></div>
          <PackageDetails count={revisionIds.length} godot={godot} plan={assetPlan} />
          {revisionIds.length > limit && <p role="alert">{t("已超出选择上限，请减少到 ", "Reduce the selection to ")}{limit}{t(" 项以内。", " items or fewer.")}</p>}
          {offline && <p role="status">{t("重新连接后可预检和打包。", "Reconnect to preview and build.")}</p>}
          {!godot && includesVoxel && <VoxelCoverWarning />}
          {godot ? <>
            <button className="outline" type="submit" disabled={!canPreview}><Icon name="scan" />{t("预检 Godot 资源", "Preview Godot assets")}</button>
            {assetPlan && !issues.length && <button type="button" className="primary" disabled={busy} onClick={buildAssets}>
              <Icon name="package" />{t("生成 Godot 资源包", "Build Godot assets")}</button>}
          </> : <>
            <button type="button" className="primary" disabled={!canPreview} onClick={()=>preview(true)}>
              <Icon name="package"/>{includesVoxel ? t("打包项目 ZIP（体素仅封面）","Build project ZIP (voxel covers only)") : t("预检并打包 ZIP","Check and build ZIP")}</button>
            <button className="outline" type="submit" disabled={!canPreview}><Icon name="scan" />{t("预检交付包", "Preview package")}</button>
          </>}
          {phase === "preview" && <p role="status">{t("正在核对版本、文件与依赖…", "Checking revisions, files and dependencies…")}</p>}
          {issues.length > 0 && <DeliveryProblems problems={issues} names={names} exclude={id => toggle([id], false)} />}
          {preflight?.digest && <a className="pw-inline-link" href="#package-manifest">{t("查看清单并生成 ZIP", "Check manifest and build ZIP")}<Icon name="arrow" /></a>}
          {archive && !historical && <a className="pw-inline-link" href="#package-status">{t("查看资源包状态", "View package status")}<Icon name="arrow" /></a>}
        </form>
        {selected && <div className="pw-divider pw-single-download"><h3>{t("单素材下载", "Individual downloads")}</h3>
          <div className="pw-row" data-profile={selected.slot.spec.profile}><FrameStrip artifact={selected.artifact} count={1} /><div><strong>{selected.slot.spec.name}</strong>
            {selected.slot.spec.name !== selected.slot.spec.variant.label && <p>{selected.slot.spec.variant.label}</p>}</div></div>
          {selectedAnimation && <dl className="pw-facts">
            <div><dt>{t("单帧尺寸", "Frame size")}</dt><dd>{selectedAnimation.frames[0]?.rect.slice(2).join(" × ")} px</dd></div>
            <div><dt>{t("精灵图集尺寸", "Sprite atlas size")}</dt><dd>{selected.artifact.width} × {selected.artifact.height} px</dd></div>
            <div><dt>{t("总帧数", "Total frames")}</dt><dd>{selectedAnimation.frames.length}</dd></div>
            <div><dt>{t("总时长", "Total duration")}</dt><dd>{selectedAnimation.frames.reduce((sum, frame) => sum + (frame.durationMs ?? 0), 0)} ms</dd></div>
          </dl>}
          {selectedAnimation && <NextAction section="review" query={previewQuery} primary={false}>
            <Icon name="play" />{t("打开播放预览", "Open animation preview")}
          </NextAction>}
          {selected.artifact.modelFiles || selected.slot.spec.production === "voxel-static" ? <>
            <VoxelDelivery mode="downloads" projectId={projectId} artifact={selected.artifact} />
            <VoxelDelivery mode="preview" projectId={projectId} artifact={selected.artifact} />
          </> : <>
          <ImageDownloads filename={selected.slot.spec.name+"-"+selected.artifact.revisionId.slice(-8)} media={media(projectId, selected.artifact.fileId)} name={"pixelforge-" + selected.artifact.revisionId}
            t={studioCopy[locale]} atlas={Boolean(selected.artifact.preview)} animatedGif={(selectedAnimation?.frames.length ?? 0) > 1} segmented />
          {selected.artifact.metadataFileId && <a className="outline" href={media(projectId, selected.artifact.metadataFileId) + "/download?format=json"} download>
            {selected.artifact.preview?.kind === "animation" ? t("下载动画数据（JSON）", "Download animation data (JSON)") : t("下载素材数据", "Download asset data")}</a>}
          {selected.artifact.sourceFiles?.map(file => <SourceDownload key={file.fileId}
            media={media(projectId, file.fileId)} revisionId={selected.artifact.revisionId} t={studioCopy[locale]}
            label={t("下载 Aseprite 源文件", "Download Aseprite source")} />)}
          {selected.artifact.auxiliary?.map(file => <a className="outline" key={file.fileId} href={media(projectId, file.fileId) + "/download?format=png"} download>
            {file.key === "atlas" ? t("下载图集 PNG", "Download PNG atlas") : t("下载图层 PNG", "Download PNG layers")}</a>)}
          </>}
        </div>}
      </Panel>}
    </div>
    {problem && <Notice code={problem} />}
    {preflight?.digest && <Panel title={t("文件与清单", "Files and manifest")} icon="folder" id="package-manifest">
      {preflight.partitions.map((part, index) => {
        const dependencies = new Map(part.manifest.entries.map(e => [e.revisionId, e.name]));
        return <section className="pw-divider" key={part.revisionIds[0]}>
        {part.warnings?.includes("voxel_cover_only") && <VoxelCoverWarning />}
        <div className="pw-row"><div className="pw-fill"><strong>{part.revisionIds.length} {t("个修订", "revisions")} · {part.files.length} {t("个文件", "files")}</strong>
          <p>{t("自动依赖", "Dependencies")} {part.dependencies.length} · {t("未压缩", "Uncompressed")} {fmt(part.contentBytes)}</p></div>
          <button type="button" className="primary" disabled={busy} onClick={() => void run(signal=>build(preflight,index,signal))}>
            <Icon name="download" />{part.warnings?.includes("voxel_cover_only") ? t("生成项目 ZIP（体素仅封面）","Build project ZIP (voxel covers only)") : t("生成 ZIP", "Build ZIP")}{preflight.partitions.length > 1 ? " " + (index + 1) : ""}</button>
        </div>
        {part.dependencies.length > 0 && <details>
          <summary>{t("查看运行依赖", "View runtime dependencies")} · {part.dependencies.length}</summary>
          <ul>{part.dependencies.map(id => <li key={id}>{dependencies.get(id)} <code>{id}</code></li>)}</ul>
        </details>}
        <div className="pw-split pw-delivery-files">
          <table><thead><tr><th scope="col">{t("名称", "Name")}</th><th scope="col">{t("大小", "Size")}</th></tr></thead><tbody>
            {part.files.slice(0, 12).map(file => <tr key={file.path}><td><Icon name="folder" /><code>{file.path}</code></td><td>{fmt(file.bytes)}</td></tr>)}
          </tbody></table>
          <details><summary><Icon name="clipboard" />manifest.json</summary>
            <pre className="pw-code">{JSON.stringify(part.manifest, null, 2)}</pre></details>
        </div>
        {part.files.length > 12 && <details><summary>{t("其余文件", "More files")} · {part.files.length - 12}</summary>
          <ul className="pw-rows">{part.files.slice(12).map(file => <li className="pw-row" key={file.path}><code className="pw-fill">{file.path}</code><span>{fmt(file.bytes)}</span></li>)}</ul>
        </details>}
      </section>;
      })}
    </Panel>}
    </>}
    {archive && <Panel title={historical ? t("交付历史", "Delivery history") + " · " + t("资源包状态", "Package status") : t("资源包状态", "Package status")} icon="download" id="package-status" accent>
      {packageError ? <Notice code={packageError} /> : !result ? <p role="status">{t("正在读取资源包…", "Loading package…")}</p> : <>
        {historical && <p>{date(result.createdAt)} · {result.revisionIds.length} {t("个修订", "revisions")}</p>}
        <div className="pw-row"><strong className="pw-fill">{result.fileName ?? [result.profile,result.id].filter(Boolean).join(" · ")}</strong><State value={unavailable ? "unavailable" : result.state} /></div>
        {unavailable && <p role="status">{t("资源包文件在存储中不可用，可以继续下载单素材。", "The package file is unavailable. Individual downloads are still available.")}</p>}
        {result.state === "ready" && !unavailable && <div className="pw-form">
          {result.report?.warnings?.includes("voxel_cover_only") && <VoxelCoverWarning />}
          <p>{result.bytes !== null ? fmt(result.bytes) : ""} · SHA-256 <code>{result.zipSha256}</code></p>
          <VerifiedArchive key={result.id} archive={result} url={base + "/exports/" + result.id + "/download"}/>
        </div>}
        {result.state === "failed" && <><Notice code={errorCode(result.error) || "export_failed"} />
          {result.jobId && <button type="button" className="outline" disabled={busy} onClick={() => void run(async signal => {
            await post(base + "/jobs/" + result.jobId + "/retry", {}, undefined, signal);
            if (!signal.aborted) setVersion(value => value + 1);
          })}>{t("重试打包", "Retry package")}</button>}</>}
      </>}
    </Panel>}
    {history?.exports.length ? <Panel title={t("交付历史", "Delivery history")} icon="clock">
      <ul className="pw-rows">{history.exports.map(item => {
        const next = new URLSearchParams(query);
        next.set("exportId", item.id);
        next.set("exportView", "history");
        if (item.profile === "godot-scene-v1" || (localTools && item.profile === "godot-v1")) next.set("format", item.profile);
        else next.delete("format");
        if (item.sceneSet) next.set("sceneSet", item.sceneSet);
        else next.delete("sceneSet");
        return <li className="pw-row" key={item.id}><Link className="pw-fill" href={"?" + next + "#package-status"}>{date(item.createdAt)} · {item.profile && item.profile+" · "}{item.sceneSet && item.sceneSet.slice(4,12)+" · "}{item.revisionIds.length} {t("个修订", "revisions")}</Link>
          <State value={result?.id===item.id?result.state:item.state} /></li>;
      })}</ul>
    </Panel> : null}
    {(pending.length > 0 || generating.length > 0 || blocked.length > 0) && <Panel title={t("尚未交付", "Not ready for delivery")} icon="clock">
      <div className="pw-actions">
        {pending.length > 0 && <NextAction section="review" query={queryScope} primary={false}>
          {pending.length} {t("项待验收", "awaiting review")}</NextAction>}
        {generating.length + blocked.length > 0 && <NextAction section="production" query={queryScope} primary={false}>
          {generating.length + blocked.length} {t("项生产未完成", "unfinished in production")}</NextAction>}
      </div>
    </Panel>}
  </>;
}
