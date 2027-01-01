"use client";
import {stageName} from "../../../src/contracts/pixel-project";
import { uiText } from "../../shared/i18n/locale";
import { online, sampleFile } from "../../shared/demo";

import Link from "next/link";
import {Recipe} from "../../features/starter/recipe";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent } from "react";
import type { AssetPreview as PreviewData } from "../../../src/contracts/asset-plan";
import type { LibraryDetailView, LibraryEffectSequence, RevisionDependency } from "../../../src/contracts/library-view";
import type { StylePayload } from "../../../src/contracts/style";
import { AssetPreview } from "../../shared/assets/asset-preview";
import { copy as previewCopy } from "../../shared/copy/prop-copy";
import { studioCopy } from "../../shared/copy/studio-copy";
import { ImageDownloads } from "../../shared/assets/image-downloads";
import { SourceDownload } from "../../shared/assets/source-download";
import { RegionPreview } from "../../shared/assets/region-preview";
import { RevisionPair, type Track } from "./revision-pair";
import { approvedAtlas, isVoxelRevision, VoxelDelivery } from "../../shared/assets/voxel-delivery";
import { post } from "../../shared/api-client";
import { WorkspaceIcon as Icon } from "../../shared/ui/workspace-icon";
import { useWorkspace } from "../../shared/layout/app-shell";
import { statusLabel, useLibraryRequest, type Labels } from "./library-data";

type Revision = LibraryDetailView["revisions"][number];

function CandidateReview({ t, saving, review }: {
  t: Labels; saving: boolean; review: (decision: "approve" | "reject", reason?: string) => Promise<void>;
}) {
  const { locale } = useWorkspace();
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState("");
  const trigger = useRef<HTMLButtonElement>(null);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (rejecting) input.current?.focus();
  }, [rejecting]);
  function cancel() {
    setReason("");
    setRejecting(false);
    trigger.current?.focus();
  }
  return <>
    <div className="pf-library-actions">
      <button type="button" className="outline" disabled={saving || rejecting} onClick={() => void review("approve")}>{t.approve}</button>
      <button ref={trigger} type="button" className="outline" disabled={saving} aria-expanded={rejecting}
        onClick={() => rejecting ? cancel() : setRejecting(true)}>{t.reject}</button>
    </div>
    {rejecting && <form className="pf-library-tag-form" onSubmit={event => {
      event.preventDefault();
      if (reason.trim()) void review("reject", reason.trim());
    }}>
      <label>{uiText(locale, "驳回原因", "Reason for rejection")}
        <input ref={input} required maxLength={1000} value={reason} disabled={saving}
          onChange={event => setReason(event.target.value)}
          onKeyDown={event => { if (event.key === "Escape" && !event.nativeEvent.isComposing) { event.stopPropagation(); cancel(); } }} />
      </label>
      <button type="submit" className="outline" disabled={saving || !reason.trim()}>{uiText(locale, "确认驳回", "Confirm rejection")}</button>
      <button type="button" className="outline" disabled={saving} onClick={cancel}>{uiText(locale, "取消", "Cancel")}</button>
    </form>}
  </>;
}

function useRevisionMedia(prefix: string, revision: Revision | undefined) {
  const file = revision?.files.find(item => item.mime === "image/png" && item.role === "normalized")
    ?? revision?.files.find(item => item.mime === "image/png");
  const metadata = isVoxelRevision(revision) ? undefined : revision?.files.find(item => item.mime === "application/json" && item.role === "metadata");
  const { data, failed } = useLibraryRequest<{ preview?: PreviewData }>(metadata ? prefix + "/media/" + metadata.id : null, 0, "default");
  const preview = data?.preview;
  const layers = preview?.kind === "layers" ? revision?.files.find(item => item.role === "layers") : undefined;
  const previewFile = layers ?? file;
  return {
    file, metadata, preview, previewFile, failed,
    loading: Boolean(metadata && !data && !failed),
    width: Number(previewFile?.metadata.width ?? 192),
    height: Number(previewFile?.metadata.height ?? 192),
  };
}

function referenceQuery(current:string,project:string,asset:string,revision:string){
  const query=new URLSearchParams(current);
  for(const key of ["stage","compare","revision","asset","project"])query.delete(key);
  query.set("project",project);
  query.set("asset",asset);
  query.set("revision",revision);
  return query;
}

function UpstreamRevisions({ prefix, projectId, revisionId, t }: {
  prefix: string; projectId: string; revisionId: string; t: Labels;
}) {
  const params=useSearchParams();
  const [open, setOpen] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const { data, failed } = useLibraryRequest<{ dependencies: RevisionDependency[] }>(
    open ? prefix + "/revisions/" + encodeURIComponent(revisionId) + "/dependencies" : null, attempt);
  return <details className="pf-library-disclosure pf-library-dependencies pf-library-upstream"
    onToggle={event => setOpen(event.currentTarget.open)}>
    <summary><Icon name="network" />{t.chain}{data && <span>{data.dependencies.length}</span>}</summary>
    {open && (failed ? <div><p role="alert">{t.failed}</p>
      <button type="button" className="outline" onClick={() => setAttempt(n => n + 1)}>{t.retry}</button></div>
      : !data ? <p role="status">{t.loading}</p>
      : !data.dependencies.length ? <p>{t.noDependencies}</p>
      : <ul>{data.dependencies.map(item => {
        const query = referenceQuery(params.toString(),projectId,item.assetId,item.revisionId);
        const url = "/library?" + query;
        const compare = !item.active && item.activeRevisionId;
        return <li key={item.revisionId}>
          <Link href={url} prefetch={false}>
            <span>{item.assetName} · #{item.number}</span><Icon name="chevron-right" />
          </Link>
          <div>
            <small>{item.direct ? t.directInput : t.indirectInput}</small>
            {compare ? <Link href={url + "&compare=" + encodeURIComponent(compare)} prefetch={false}
              aria-label={item.assetName + " #" + item.number + " · " + t.compareInput + " #" + item.activeNumber}>
              {t.compareInput} #{item.activeNumber}</Link>
              : <small data-active={item.active}>{item.active ? t.activeInput : t.unapprovedInput}</small>}
          </div>
        </li>;
      })}</ul>)}
  </details>;
}

export function AssetInspector({ prefix, projectId, id, t, back, onChanged }: {
  prefix: string; projectId: string; id: string; t: Labels; back: string; onChanged: () => void;
}) {
  const { locale,localTools } = useWorkspace();
  const router = useRouter();
  const params = useSearchParams();
  const panel = useRef<HTMLElement>(null);
  const [refresh, setRefresh] = useState(0);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState(false);
  const [reviewError, setReviewError] = useState(false);
  const [showStyle, setShowStyle] = useState(false);
  const url = prefix + "/assets/" + encodeURIComponent(id);
  const { data, failed } = useLibraryRequest<LibraryDetailView>(url, refresh);
  const selected = params.get("revision") ? data?.revisions.find(revision => revision.id === params.get("revision"))
    : data?.revisions.find(revision => revision.id === data.asset.approvedRevisionId) ?? data?.revisions[0];
  const recipeReport=selected?.technicalReport as {example?:boolean;recipeImport?:string;workspaceEdit?:{strategy?:string}}|null;
  const compared = selected && data?.revisions.find(revision => revision.id === params.get("compare") && revision.id !== selected?.id);
  const sequence = selected && data?.effectSequences?.[selected.id];
  const stage = sequence?.stages.find(item => item.stage === params.get("stage"));
  const title = sequence?.name ?? data?.asset.name ?? "";
  const phases = previewCopy[locale].phases;
  const currentMedia = useRevisionMedia(prefix, selected);
  const comparedMedia = useRevisionMedia(prefix, stage ? undefined : compared);
  function track(revision:Revision|undefined,media:ReturnType<typeof useRevisionMedia>):Track|undefined {
    if(!revision||stage||media.loading||media.failed||revision.status==="rejected")return;
    const label=(revision.id===data?.asset.approvedRevisionId?t.activeInput:t.revision)+" #"+revision.number;
    const url=(key:string)=>sampleFile(prefix+"/media/"+encodeURIComponent(key));
    if(isVoxelRevision(revision)){
      const atlas=localTools&&!online&&approvedAtlas(revision);
      if(!atlas)return;
      const n=atlas.size;
      return {label,src:url(atlas.id),kind:"voxel",frames:Array.from({length:8},(_,i)=>({rect:[i*n,0,n,n]}))};
    }
    if(!media.file||media.previewFile!==media.file)return;
    const src=url(media.file.id);
    if(media.preview?.kind==="animation"){
      const frames=media.preview.frames;
      if(!frames.length||frames.length>512||frames.some(f=>!Array.isArray(f.rect)||f.rect.length!==4))return;
      return {label,src,kind:"animation",frames};
    }
    if(media.preview)return;
    return {label,src,kind:"still",frames:[{rect:[0,0,media.width,media.height]}]};
  }
  const style = useLibraryRequest<{ style: { payload: StylePayload } }>(
    showStyle && selected?.styleRevisionId ? prefix + "/style/" + selected.styleRevisionId : null);
  const dependencies = selected ? (data?.lineage[selected.id] ?? []).filter(
    ref => !sequence?.stages.some(item => item.revisionId === ref.revisionId)) : [];
  const frame = currentMedia.preview?.kind === "animation" ? currentMedia.preview.frames[0] : undefined;
  const drawWidth = frame?.rect[2] ?? currentMedia.file?.metadata.width;
  const drawHeight = frame?.rect[3] ?? currentMedia.file?.metadata.height;
  const downloads = selected && (isVoxelRevision(selected) ?
    <VoxelDelivery mode="downloads" title={title} projectId={projectId} revision={selected} /> :
    <RevisionDownloads title={title} prefix={prefix} revision={selected} media={currentMedia} t={t} preferGif={Boolean(sequence)} />);

  useEffect(() => {
    panel.current?.focus({ preventScroll: true });
    panel.current?.scrollIntoView({ block: "start" });
  }, []);

  function changeRevision(key: "revision" | "compare", value: string) {
    const next = new URLSearchParams(params);
    next.set("project", projectId);
    next.set("asset", id);
    if (value) next.set(key, value);
    else next.delete(key);
    if (key === "revision" && next.get("compare") === value) next.delete("compare");
    router.push("/library?" + next, { scroll: false });
  }

  function stageHref(value?: LibraryEffectSequence["stages"][number]["stage"]) {
    const next = new URLSearchParams(params);
    if (value) next.set("stage", value);
    else next.delete("stage");
    return "/library?" + next;
  }

  async function review(decision: "approve" | "reject" | "promote", reason?: string) {
    if (!data || !selected || saving || (decision === "reject" && !reason) || !window.confirm(t.reviewConfirm)) return;
    setSaving(true);
    setReviewError(false);
    try {
      await post(url + "/reviews", { decision, revisionId: selected.id, expectedActiveRevisionId: data.asset.approvedRevisionId, reason });
      setRefresh(previous => previous + 1);
      onChanged();
    } catch { setReviewError(true); }
    finally { setSaving(false); }
  }

  async function updateTag(tag: string, enabled: boolean) {
    setSaving(true);
    setSaveError(false);
    try {
      await post(url + "/tags", { tag, enabled });
      setRefresh(previous => previous + 1);
      onChanged();
    } catch { setSaveError(true); }
    finally { setSaving(false); }
  }

  function tagSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const tag = String(new FormData(form).get("tag") ?? "").trim();
    if (tag && !saving) {
      void updateTag(tag, true);
      form.reset();
    }
  }

  return <section ref={panel} className="pf-library-panel pf-library-inspector" id="asset-detail" tabIndex={-1}>
    <Link className="outline pf-library-back" href={back} scroll={false}><Icon name="chevron-right" />{t.back}</Link>
    {failed ? <div className="pf-library-message"><p role="alert">{t.failed}</p>
      <button className="outline" type="button" onClick={() => setRefresh(value => value + 1)}>{t.retry}</button>
    </div> : !data ? <p role="status">{t.loading}</p> : <>
      <header className="pf-library-detail-heading">
        <h2>{title}</h2>
        {selected && <span className="pf-library-state" data-state={selected.status}>
          <Icon name={selected.status === "approved" ? "check-round" : selected.status === "candidate" ? "clock" : "alert"} />
          {statusLabel(t, selected.status)}
        </span>}
      </header>
      {localTools&&selected&&selected.id===data.asset.approvedRevisionId&&(sequence||recipeReport?.workspaceEdit?.strategy==="pixel-animation")&&
        <Link className="outline" prefetch={false} href={"/studio/projects/"+encodeURIComponent(projectId)+"/agent?"+
          new URLSearchParams({workbench:"canvas",assetId:id,openPixel:selected.id})}>
          <Icon name="edit"/>{uiText(locale,"继续编辑动画","Edit animation")}</Link>}
      {params.get("revision") && !selected && <p role="alert">{uiText(locale, "此修订不可用。", "Revision unavailable.")}
        <button type="button" className="outline" onClick={()=>changeRevision("revision","")}>{t.activeInput}</button></p>}
      {sequence && <nav className="pf-library-stages" aria-label={t.stages}>
        <Link href={stageHref()} scroll={false} aria-current={!stage || undefined}>{phases.sequence}</Link>
        {sequence.stages.map(item => <Link key={item.stage} href={stageHref(item.stage)} scroll={false}
          aria-current={stage?.stage === item.stage || undefined}>
          {stageName(phases,item.stage,item.label)} <small>{item.frameCount} {t.frameUnit}</small>
        </Link>)}
      </nav>}
      {stage && selected && recipeReport?.workspaceEdit?.strategy==="pixel-animation" ?
        <EditedStage key={selected.id+stage.stage} prefix={prefix} media={currentMedia} revision={selected}
          stage={stage} title={title+" · "+stageName(phases,stage.stage,stage.label)} t={t}/>
        : stage ? <StageInspector key={stage.revisionId} prefix={prefix} stage={stage} title={title + " · " + stageName(phases,stage.stage,stage.label)} t={t} />
        : selected ? <>
        {compared && <p className="pf-library-spec">{uiText(locale, "正在查看", "Viewing")} #{selected.number} · {data.asset.approvedRevisionId?
          t.activeInput+" #"+(data.revisions.find(r=>r.id===data.asset.approvedRevisionId)?.number??"—"):t.unapprovedInput}</p>}
        <RevisionPair key={JSON.stringify([prefix,id,selected.id,compared?.id,refresh])} left={track(selected,currentMedia)} right={track(compared,comparedMedia)}>
        <div className="pf-library-revisions" data-comparing={Boolean(compared)}>
          <RevisionPreview key={selected.id} projectId={projectId} prefix={prefix} revision={selected} media={currentMedia} title={title} t={t}
            labelled={Boolean(compared)} autoPlay={!compared&&recipeReport?.workspaceEdit?.strategy==="pixel-animation"?"all":Boolean(sequence && !compared)} stagePicker={!sequence} />
          {compared && <RevisionPreview key={compared.id} projectId={projectId} prefix={prefix} revision={compared} media={comparedMedia} title={title} t={t}
            labelled stagePicker={!sequence} />}
        </div>
        </RevisionPair>
        {!online && localTools && !compared && !sequence && !isVoxelRevision(selected) && selected.status==="approved" &&
          currentMedia.file && !currentMedia.failed && !currentMedia.loading && currentMedia.preview?.kind!=="layers" &&
          <RegionPreview key={selected.id} locale={locale} src={prefix+"/media/"+encodeURIComponent(currentMedia.file.id)}
            kind={currentMedia.preview?.kind==="tiles"?"tile":currentMedia.preview?"frame":"pixel"}
            rects={currentMedia.preview?.frames.map(f=>f.rect)??[[0,0,currentMedia.width,currentMedia.height]]}/>}
        {(online || localTools) && selected.status==="approved" && Boolean(recipeReport?.example||recipeReport?.recipeImport)&&
          <Recipe key={"recipe-"+selected.id} id={selected.id} project={projectId}/>}
        {selected.status==="approved"&&<details className="pf-library-disclosure">
          <summary>{uiText(locale, "复用此修订", "Reuse revision")} #{selected.number}</summary>
          <p>{uiText(locale, "链接固定到此版本，引用保留来源关系。下载文件为独立副本，不跟随更新。", "The link pins this source revision. A downloaded copy is independent.")}</p>
          <Link prefetch={false} href={"/library?"+referenceQuery(params.toString(),projectId,id,selected.id)}>
            {title} · #{selected.number} · {uiText(locale, "固定版本链接", "Pinned link")}</Link>
        </details>}
        {sequence && downloads}
        <div className="pf-library-revision-options" role="group" aria-label={t.revisionOptions}>
          <label>{t.selectedRevision}
            <select value={selected.id} onChange={event => changeRevision("revision", event.target.value)}>
              {data.revisions.map(revision => <option key={revision.id} value={revision.id}>
                {t.revision} #{revision.number} · {statusLabel(t, revision.status)}
              </option>)}
            </select>
          </label>
          <label>{t.compare}
            <select value={compared?.id ?? ""} disabled={data.revisions.length < 2} onChange={event => changeRevision("compare", event.target.value)}>
              <option value="">{data.revisions.length < 2 ? t.noOlderRevision : t.none}</option>
              {data.revisions.filter(revision => revision.id !== selected.id).map(revision => <option key={revision.id} value={revision.id}>
                {t.revision} #{revision.number} · {statusLabel(t, revision.status)}
              </option>)}
            </select>
          </label>
        </div>
        {typeof drawWidth === "number" && typeof drawHeight === "number" &&
          <p className="pf-library-spec"><Icon name="image" />{drawWidth} × {drawHeight} px</p>}
        {!sequence && isVoxelRevision(selected) && downloads}
        {!online && selected.status === "candidate" && <CandidateReview key={selected.id} t={t} saving={saving} review={review} />}
        {!online && selected.status === "approved" && selected.id !== data.asset.approvedRevisionId &&
          <button type="button" className="outline" disabled={saving} onClick={() => void review("promote")}>{t.promote}</button>}
        {reviewError && <p role="alert">{t.reviewFailed}</p>}
        <details key={"dependencies-"+selected.id} className="pf-library-disclosure pf-library-dependencies"
          open={dependencies.length > 0 && dependencies.length <= 2}>
          <summary><Icon name="link" />{t.dependencies}{dependencies.length > 0 && <span>{dependencies.length}</span>}</summary>
          {dependencies.length ? <ul>
            {dependencies.map((ref, index) => <li key={ref.revisionId + index}>
              <Link href={"/library?" + referenceQuery(params.toString(),projectId,ref.assetId,ref.revisionId)}>
                <span>{ref.assetName} · #{ref.number}</span><Icon name="chevron-right" />
              </Link>
            </li>)}
          </ul> : <p>{t.noDependencies}</p>}
        </details>
        {!online && <UpstreamRevisions key={selected.id + ":" + refresh} prefix={prefix}
          projectId={projectId} revisionId={selected.id} t={t} />}
        {!sequence && !isVoxelRevision(selected) && downloads}
        {selected.styleRevisionId && <details className="pf-library-disclosure" onToggle={event => setShowStyle(event.currentTarget.open)}>
          <summary>{t.style}</summary>
          {style.failed ? <p role="alert">{t.failed}</p>
            : style.data ? <pre>{JSON.stringify(style.data.style.payload, null, 2)}</pre> : <p role="status">{t.loading}</p>}
        </details>}
        <details className="pf-library-disclosure"><summary>{t.parameters}</summary><pre>{JSON.stringify(selected.payload, null, 2)}</pre></details>
        <details className="pf-library-disclosure"><summary>{t.details}</summary>
          <p>{title} · v{selected.number} · {Number(drawWidth)||"—"} × {Number(drawHeight)||"—"} px · {statusLabel(t,selected.status)}</p>
          <details><summary>{uiText(locale, "原始数据", "Raw data")}</summary>
          <pre>{JSON.stringify({ origin: selected.origin, styleRevision: selected.styleRevisionId,
            digest: selected.payloadDigest, report: selected.technicalReport }, null, 2)}</pre></details>
        </details>
      </> : <p className="pf-library-muted">{t.emptyStatus}</p>}
      {!online && <details className="pf-library-disclosure"><summary>{t.tags}</summary>
        {data.tags.length > 0 && <ul className="pf-library-tags">
          {data.tags.map(tag => <li key={tag}><button type="button" className="outline" disabled={saving}
            aria-label={t.removeTag + " " + tag} onClick={() => void updateTag(tag, false)}>{tag} <Icon name="close" /></button></li>)}
        </ul>}
        <form className="pf-library-tag-form" onSubmit={tagSubmit}>
          <label>{t.tag}<input name="tag" required maxLength={48} autoComplete="off" /></label>
          <button className="outline" type="submit" disabled={saving}>{t.tagAdd}</button>
        </form>
        {saveError && <p role="alert">{t.saveFailed}</p>}
      </details>}
    </>}
  </section>;
}

// The stage-source links describe provenance. After hand edits, the source
// revision is no longer the image the user approved.
function EditedStage({prefix,media,revision,stage,title,t}:{
  prefix:string;media:ReturnType<typeof useRevisionMedia>;revision:Revision;
  stage:LibraryEffectSequence["stages"][number];title:string;t:Labels;
}){
  if(media.loading)return <p role="status">{t.loading}</p>;
  const preview=media.preview;
  const range=preview?.stages?.find(s=>s.stage===stage.stage);
  if(media.failed||preview?.kind!=="animation"||!range||range.frameCount!==stage.frameCount||
    !Number.isInteger(range.firstFrame)||range.firstFrame<0||range.firstFrame+stage.frameCount>preview.frames.length)
    return <p role="alert">{t.stageUnavailable}</p>;
  const frames=preview.frames.slice(range.firstFrame,range.firstFrame+range.frameCount);
  const slice={...preview,frames,stages:[{...range,firstFrame:0}]};
  return <RevisionPreview prefix={prefix} revision={revision} media={{...media,preview:slice}}
    title={title} t={t} autoPlay="all" stagePicker={false}/>;
}

function StageInspector({ prefix, stage, title, t }: {
  prefix: string; stage: LibraryEffectSequence["stages"][number]; title: string; t: Labels;
}) {
  const { data, failed } = useLibraryRequest<LibraryDetailView>(prefix + "/assets/" + encodeURIComponent(stage.assetId));
  const revision = data?.revisions.find(item => item.id === stage.revisionId);
  const media = useRevisionMedia(prefix, revision);
  if (failed || (data && !revision)) return <p role="alert">{t.stageUnavailable}</p>;
  if (!revision) return <p role="status">{t.loading}</p>;
  return <>
    <RevisionPreview prefix={prefix} revision={revision} media={media} title={title} t={t} />
    <RevisionDownloads title={title} prefix={prefix} revision={revision} media={media} t={t} preferGif />
  </>;
}

function RevisionDownloads({ title, prefix, revision, media, t, preferGif = false }: {
  title:string; prefix: string; revision: Revision; media: ReturnType<typeof useRevisionMedia>; t: Labels; preferGif?: boolean;
}) {
  const { locale } = useWorkspace();
  if (revision.status !== "approved") return <p className="pf-library-muted">{t.blockedExport}</p>;
  if (media.loading) return <p role="status">{t.loading}</p>;
  const animation = media.preview?.kind === "animation";
  const gif = media.preview?.kind === "animation" && media.preview.frames.length > 1;
  return <div className="pf-library-downloads">
    {media.file && <ImageDownloads key={media.file.id} media={prefix + "/media/" + media.file.id}
      filename={title+"-v"+revision.number} name={"pixelforge-" + revision.id} t={studioCopy[locale]} segmented
      atlas={animation} animatedGif={gif} gifAsFormat preferGif={preferGif} />}
    <div className="pf-library-file-links">
      {media.metadata && <a download={online || undefined} href={online ? sampleFile(media.metadata.id,"json") : prefix + "/media/" + media.metadata.id + "/download?format=json&name=" + revision.id}>{t.metadata}</a>}
      {revision.files.filter(file => file.role === "editable-source" && file.fileKey === "aseprite-source").map(file =>
        <SourceDownload key={file.id} media={prefix + "/media/" + file.id} revisionId={revision.id} t={studioCopy[locale]}
          label={uiText(locale, "下载 Aseprite 源文件", "Download Aseprite source")} />)}
      {revision.files.filter(file => file.role === "atlas" || file.role === "layers").map(file => <a key={file.id}
        href={prefix + "/media/" + file.id + "/download?format=png&name=" + revision.id + "-" + file.role}>
        {file.role === "atlas" ? t.atlas : t.layers}
      </a>)}
    </div>
  </div>;
}

function RevisionPreview({ projectId, prefix, revision, media, title, t, labelled = false, autoPlay = false, stagePicker = true }: {
  projectId?: string; prefix: string; revision: Revision; media: ReturnType<typeof useRevisionMedia>; title: string; t: Labels;
  labelled?: boolean; autoPlay?: boolean | "all"; stagePicker?: boolean;
}) {
  const { locale } = useWorkspace();
  const [unavailable, setUnavailable] = useState(false);
  const caption = t.revision + " #" + revision.number + " · " + statusLabel(t, revision.status);
  return <section className="pf-library-revision">
    {labelled && <h3>{caption}</h3>}
    {projectId && isVoxelRevision(revision) ? <VoxelDelivery mode="preview" projectId={projectId} revision={revision} />
      : media.loading ? <p className="pf-library-preview-empty" role="status">{t.loading}</p>
      : media.previewFile && !unavailable ? <AssetPreview
        key={media.previewFile.id} image={{ title: labelled ? title + " · " + caption : title, width: media.width, height: media.height }}
        src={sampleFile(prefix + "/media/" + media.previewFile.id)} preview={media.preview} t={previewCopy[locale]}
        studio={studioCopy[locale]} scrub autoPlay={autoPlay} stagePicker={stagePicker} maxPreviewSize={240}
        onImageError={() => setUnavailable(true)} />
      : <p className="pf-library-preview-empty">{unavailable ? t.fileUnavailable : t.noPreview}</p>}
  </section>;
}
