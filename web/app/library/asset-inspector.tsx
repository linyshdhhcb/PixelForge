"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useState, type FormEvent } from "react";
import type { AssetPreview as PreviewData } from "../../../src/contracts/asset-plan";
import type { LibraryDetailView } from "../../../src/contracts/library-view";
import type { StylePayload } from "../../../src/contracts/style";
import { AssetPreview } from "../../shared/assets/asset-preview";
import { copy as previewCopy } from "../../shared/copy/prop-copy";
import { studioCopy } from "../../shared/copy/studio-copy";
import { ImageDownloads } from "../../shared/assets/image-downloads";
import { post } from "../../shared/api-client";
import { WorkspaceIcon as Icon } from "../../shared/ui/workspace-icon";
import { useWorkspace } from "../../shared/layout/app-shell";
import { statusLabel, useLibraryRequest, type Labels } from "./library-data";

type Revision = LibraryDetailView["revisions"][number];

function useRevisionMedia(prefix: string, revision: Revision | undefined) {
  const file = revision?.files.find(item => item.mime === "image/png" && item.role === "normalized")
    ?? revision?.files.find(item => item.mime === "image/png");
  const metadata = revision?.files.find(item => item.mime === "application/json" && item.role === "metadata");
  const { data, failed } = useLibraryRequest<{ preview?: PreviewData }>(metadata ? prefix + "/media/" + metadata.id : null);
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

export function AssetInspector({ prefix, projectId, id, t, back, onChanged }: {
  prefix: string; projectId: string; id: string; t: Labels; back: string; onChanged: () => void;
}) {
  const { locale } = useWorkspace();
  const router = useRouter();
  const params = useSearchParams();
  const [refresh, setRefresh] = useState(0);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState(false);
  const [reviewError, setReviewError] = useState(false);
  const [showStyle, setShowStyle] = useState(false);
  const url = prefix + "/assets/" + encodeURIComponent(id);
  const { data, failed } = useLibraryRequest<LibraryDetailView>(url, refresh);
  const selected = data?.revisions.find(revision => revision.id === params.get("revision"))
    ?? data?.revisions.find(revision => revision.id === data.asset.approvedRevisionId) ?? data?.revisions[0];
  const compared = data?.revisions.find(revision => revision.id === params.get("compare") && revision.id !== selected?.id);
  const currentMedia = useRevisionMedia(prefix, selected);
  const comparedMedia = useRevisionMedia(prefix, compared);
  const style = useLibraryRequest<{ style: { payload: StylePayload } }>(
    showStyle && selected?.styleRevisionId ? prefix + "/style/" + selected.styleRevisionId : null);
  const dependencies = selected ? data?.lineage[selected.id] ?? [] : [];
  const frame = currentMedia.preview?.kind === "animation" ? currentMedia.preview.frames[0] : undefined;
  const drawWidth = frame?.rect[2] ?? currentMedia.file?.metadata.width;
  const drawHeight = frame?.rect[3] ?? currentMedia.file?.metadata.height;

  function changeRevision(key: "revision" | "compare", value: string) {
    const next = new URLSearchParams(params);
    next.set("project", projectId);
    next.set("asset", id);
    if (value) next.set(key, value);
    else next.delete(key);
    if (key === "revision" && next.get("compare") === value) next.delete("compare");
    router.replace("/library?" + next, { scroll: false });
  }

  async function review(decision: "approve" | "reject" | "promote") {
    if (!data || !selected || saving || !window.confirm(t.reviewConfirm)) return;
    setSaving(true);
    setReviewError(false);
    try {
      await post(url + "/reviews", { decision, revisionId: selected.id, expectedActiveRevisionId: data.asset.approvedRevisionId });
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

  return <section className="pf-library-panel pf-library-inspector" id="asset-detail" tabIndex={-1}>
    <Link className="outline pf-library-back" href={back}><Icon name="chevron-right" />{t.back}</Link>
    {failed ? <div className="pf-library-message"><p role="alert">{t.failed}</p>
      <button className="outline" type="button" onClick={() => setRefresh(value => value + 1)}>{t.retry}</button>
    </div> : !data ? <p role="status">{t.loading}</p> : <>
      <header className="pf-library-detail-heading">
        <h2>{data.asset.name}</h2>
        {selected && <span className="pf-library-state" data-state={selected.status}>
          <Icon name={selected.status === "approved" ? "check-round" : selected.status === "candidate" ? "clock" : "alert"} />
          {statusLabel(t, selected.status)}
        </span>}
      </header>
      {selected ? <>
        <div className="pf-library-revisions" data-comparing={Boolean(compared)}>
          <RevisionPreview key={selected.id} prefix={prefix} revision={selected} media={currentMedia} title={data.asset.name} t={t}
            labelled={Boolean(compared)} />
          {compared && <RevisionPreview key={compared.id} prefix={prefix} revision={compared} media={comparedMedia} title={data.asset.name} t={t} labelled />}
        </div>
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
        {selected.status === "candidate" && <div className="pf-library-actions">
          <button type="button" className="outline" disabled={saving} onClick={() => void review("approve")}>{t.approve}</button>
          <button type="button" className="outline" disabled={saving} onClick={() => void review("reject")}>{t.reject}</button>
        </div>}
        {selected.status === "approved" && selected.id !== data.asset.approvedRevisionId &&
          <button type="button" className="outline" disabled={saving} onClick={() => void review("promote")}>{t.promote}</button>}
        {reviewError && <p role="alert">{t.reviewFailed}</p>}
        <details className="pf-library-disclosure">
          <summary><Icon name="link" />{t.dependencies}{dependencies.length > 0 && <span>{dependencies.length}</span>}</summary>
          {dependencies.length ? <ul>
            {dependencies.map((ref, index) => <li key={ref.revisionId + index}>
              <Link href={"/library?" + new URLSearchParams({ project: projectId, asset: ref.assetId, revision: ref.revisionId })}>
                {ref.assetName} · #{ref.number}
              </Link>
            </li>)}
          </ul> : <p>{t.noDependencies}</p>}
        </details>
        {selected.status === "approved" ? <div className="pf-library-downloads">
          {currentMedia.file && <ImageDownloads key={currentMedia.file.id}
            media={prefix + "/media/" + currentMedia.file.id} name={"pixelforge-" + selected.id} t={studioCopy[locale]} segmented
            atlas={currentMedia.preview?.kind === "animation"} animatedGif={currentMedia.preview?.kind === "animation" && currentMedia.preview.frames.length > 1} gifAsFormat />}
          <div className="pf-library-file-links">
            {currentMedia.metadata && <a href={prefix + "/media/" + currentMedia.metadata.id + "/download?format=json&name=" + selected.id}>{t.metadata}</a>}
            {selected.files.filter(file => file.role === "atlas" || file.role === "layers").map(file => <a key={file.id}
              href={prefix + "/media/" + file.id + "/download?format=png&name=" + selected.id + "-" + file.role}>
              {file.role === "atlas" ? t.atlas : t.layers}
            </a>)}
          </div>
        </div> : <p className="pf-library-muted">{t.blockedExport}</p>}
        {selected.styleRevisionId && <details className="pf-library-disclosure" onToggle={event => setShowStyle(event.currentTarget.open)}>
          <summary>{t.style}</summary>
          {style.failed ? <p role="alert">{t.failed}</p>
            : style.data ? <pre>{JSON.stringify(style.data.style.payload, null, 2)}</pre> : <p role="status">{t.loading}</p>}
        </details>}
        <details className="pf-library-disclosure"><summary>{t.parameters}</summary><pre>{JSON.stringify(selected.payload, null, 2)}</pre></details>
        <details className="pf-library-disclosure"><summary>{t.details}</summary>
          <pre>{JSON.stringify({ origin: selected.origin, styleRevision: selected.styleRevisionId,
            digest: selected.payloadDigest, report: selected.technicalReport }, null, 2)}</pre>
        </details>
      </> : <p className="pf-library-muted">{t.emptyStatus}</p>}
      <details className="pf-library-disclosure"><summary>{t.tags}</summary>
        {data.tags.length > 0 && <ul className="pf-library-tags">
          {data.tags.map(tag => <li key={tag}><button type="button" className="outline" disabled={saving}
            aria-label={t.removeTag + " " + tag} onClick={() => void updateTag(tag, false)}>{tag} ×</button></li>)}
        </ul>}
        <form className="pf-library-tag-form" onSubmit={tagSubmit}>
          <label>{t.tag}<input name="tag" required maxLength={48} autoComplete="off" /></label>
          <button className="outline" type="submit" disabled={saving}>{t.tagAdd}</button>
        </form>
        {saveError && <p role="alert">{t.saveFailed}</p>}
      </details>
    </>}
  </section>;
}

function RevisionPreview({ prefix, revision, media, title, t, labelled }: {
  prefix: string; revision: Revision; media: ReturnType<typeof useRevisionMedia>; title: string; t: Labels; labelled: boolean;
}) {
  const { locale } = useWorkspace();
  const [unavailable, setUnavailable] = useState(false);
  const caption = t.revision + " #" + revision.number + " · " + statusLabel(t, revision.status);
  return <section className="pf-library-revision">
    {labelled && <h3>{caption}</h3>}
    {media.loading ? <p className="pf-library-preview-empty" role="status">{t.loading}</p>
      : media.previewFile && !unavailable ? <AssetPreview
        key={media.previewFile.id} image={{ title: labelled ? title + " · " + caption : title, width: media.width, height: media.height }}
        src={prefix + "/media/" + media.previewFile.id} preview={media.preview} t={previewCopy[locale]}
        studio={studioCopy[locale]} scrub maxPreviewSize={240} onImageError={() => setUnavailable(true)} />
      : <p className="pf-library-preview-empty">{unavailable ? t.fileUnavailable : t.noPreview}</p>}
  </section>;
}
