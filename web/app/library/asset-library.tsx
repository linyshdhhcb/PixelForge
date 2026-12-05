"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import type { LibraryDetailView as Detail, LibraryPageView as SearchResult } from "../../../src/contracts/library-view";
import type { AssetPreview as PreviewData } from "../../../src/contracts/asset-plan";
import type { StylePayload } from "../../../src/contracts/style";
import { AssetPreview } from "../asset-preview";
import { copy as previewCopy } from "../prop-copy";
import { studioCopy } from "../studio-copy";
import { ImageDownloads } from "../studio-downloads";
import { projectIdPattern, type Project } from "../studio-session";
import { api, post } from "../workspace-api";
import { useWorkspace } from "../workspace-shell";

type Labels = typeof copy["en"] | typeof copy["zh-CN"];
const copy = {
  "zh-CN": {
    title: "资产库", project: "项目", choose: "请选择项目", name: "资产名称或 ID", family: "类别",
    status: "状态", tag: "标签", form: "产物形态", all: "全部", search: "检索资产", results: "项资产",
    empty: "当前条件没有匹配资产。", failed: "读取失败，请重试。", loading: "正在读取…", previous: "上一页",
    next: "下一页", back: "返回资产库", revision: "修订", compare: "对照修订", origin: "来源",
    dependencies: "关联资产与依赖", noDependencies: "暂无关联修订", metadata: "下载元数据", noPreview: "此修订没有图片预览。",
    approved: "已批准", candidate: "待审核", rejected: "已驳回", emptyStatus: "未生成",
    still: "静态", clip: "动画", tile: "瓦片", layout: "布局", none: "无", tagAdd: "添加标签",
    removeTag: "移除", saveFailed: "无法保存标签。", details: "来源与技术质检", blockedExport: "待批准后可下载图片。",
    approve: "批准修订", reject: "驳回修订", promote: "设为当前修订", reviewConfirm: "确认更新此资产修订的审核状态？",
    reviewFailed: "审核未保存。修订可能已变化，请重试。", style: "生效的风格合同", parameters: "资产规格与数据",
    layers: "下载图层 PNG", atlas: "下载图集 PNG",
    importRig: "导入骨骼模型",
  },
  en: {
    title: "Asset library", project: "Project", choose: "Choose a project", name: "Asset name or ID", family: "Category",
    status: "Status", tag: "Tag", form: "Output type", all: "All", search: "Search assets", results: "assets",
    empty: "No assets match these filters.", failed: "Could not load the library. Try again.", loading: "Loading…", previous: "Previous",
    next: "Next", back: "Back to library", revision: "Revision", compare: "Compare revision", origin: "Origin",
    dependencies: "Related assets and dependencies", noDependencies: "No linked revisions", metadata: "Download metadata", noPreview: "This revision has no image preview.",
    approved: "Approved", candidate: "Pending review", rejected: "Rejected", emptyStatus: "Not generated",
    still: "Still", clip: "Animation", tile: "Tile", layout: "Layout", none: "None", tagAdd: "Add tag",
    removeTag: "Remove", saveFailed: "Could not save tag.", details: "Provenance and technical checks", blockedExport: "Approve this revision to download images.",
    approve: "Approve revision", reject: "Reject revision", promote: "Set as current revision", reviewConfirm: "Update the review state of this asset revision?",
    reviewFailed: "Review could not be saved. The revision may have changed. Try again.", style: "Effective style contract", parameters: "Asset specification and data",
    layers: "Download layers PNG", atlas: "Download atlas PNG",
    importRig: "Import rigged model",
  },
} as const;
const families = ["character", "item", "equipment", "vfx", "texture", "tileset", "ui", "portrait", "font", "audio", "map"] as const;
const familyNames: Record<typeof families[number], string> = {
  character: "角色", item: "道具", equipment: "装备", vfx: "特效", texture: "纹理", tileset: "瓦片集",
  ui: "界面", portrait: "头像", font: "字体", audio: "音频", map: "地图",
};

function useLibraryRequest<T>(url: string | null, refresh = 0) {
  const [result, setResult] = useState<{ url: string; value: T } | null>(null);
  const [errorUrl, setErrorUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!url) return;
    const controller = new AbortController();
    void api<T>(url, { signal: controller.signal }).then(value => {
      if (!controller.signal.aborted) { setResult({ url, value }); setErrorUrl(null); }
    }, () => {
      if (!controller.signal.aborted) setErrorUrl(url);
    });
    return () => controller.abort();
  }, [url, refresh]);
  return { data: result?.url === url ? result?.value : undefined, failed: Boolean(url && errorUrl === url) };
}

function statusLabel(t: Labels, status: string) {
  if (status === "empty") return t.emptyStatus;
  if (status === "approved" || status === "candidate" || status === "rejected") return t[status];
  return status;
}

export function AssetLibrary() {
  const { locale } = useWorkspace();
  const t = copy[locale];
  const router = useRouter();
  const params = useSearchParams();
  const project = params.get("project") ?? "";
  const projectId = projectIdPattern.test(project) ? project : "";
  const id = params.get("asset");
  const filters = new URLSearchParams();
  for (const key of ["q", "family", "tag", "form", "status", "page"]) {
    const value = params.get(key);
    if (value) filters.set(key, value);
  }
  const prefix = `/api/v1/projects/${encodeURIComponent(projectId)}`;
  const projects = useLibraryRequest<{ projects: Project[] }>("/api/v1/projects");
  const results = useLibraryRequest<SearchResult>(projectId && !id ? `${prefix}/assets/search?${filters}` : null);
  const href = (extra: Record<string, string> = {}) => `/library?${new URLSearchParams({ ...Object.fromEntries(filters), project: projectId, ...extra })}`;
  const familyName = (family: string) => locale === "zh-CN" ? familyNames[family as keyof typeof familyNames] ?? family : family;
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const next = new URLSearchParams({ project: projectId });
    for (const [key, value] of data) if (typeof value === "string" && value.trim()) next.set(key, value.trim());
    router.push(`/library?${next}`);
  }
  return (
    <main className="pf-studio pf-studio-main pf-library">
      <header className="pf-stage-heading">
        <h1>{t.title}</h1>
        <Link className="outline" href={projectId ? `/library/import?project=${encodeURIComponent(projectId)}` : "/library/import"}>{t.importRig}</Link>
        <label>{t.project}
          <select value={projectId} disabled={!projects.data} onChange={event => router.push(`/library?project=${encodeURIComponent(event.target.value)}`)}>
            <option value="">{t.choose}</option>
            {projects.data?.projects.map(entry => <option key={entry.id} value={entry.id}>{entry.name}</option>)}
          </select>
        </label>
      </header>
      {projects.failed && <p role="alert">{t.failed}</p>}
      {!projectId ? <p role="status">{t.choose}</p> : id ? (
        <AssetDetail key={`${projectId}:${id}`} prefix={prefix} projectId={projectId} id={id} t={t} back={href()} />
      ) : <>
        <form key={filters.toString()} className="pf-studio-panel pf-library-filters" onSubmit={submit}>
          <label>{t.name}<input name="q" type="search" maxLength={120} defaultValue={params.get("q") ?? ""} /></label>
          <label>{t.family}<select name="family" defaultValue={params.get("family") ?? ""}>
            <option value="">{t.all}</option>{families.map(family => <option key={family} value={family}>{familyName(family)}</option>)}
          </select></label>
          <label>{t.form}<select name="form" defaultValue={params.get("form") ?? ""}>
            <option value="">{t.all}</option>{(["still", "clip", "tile", "layout"] as const).map(form => <option key={form} value={form}>{t[form]}</option>)}
          </select></label>
          <label>{t.status}<select name="status" defaultValue={params.get("status") ?? ""}>
            <option value="">{t.all}</option>{["approved", "candidate", "rejected", "empty"].map(status => <option key={status} value={status}>{statusLabel(t, status)}</option>)}
          </select></label>
          <label>{t.tag}<input name="tag" maxLength={48} defaultValue={params.get("tag") ?? ""} /></label>
          <button className="primary" type="submit">{t.search}</button>
        </form>
        {results.failed ? <p role="alert">{t.failed}</p> : !results.data ? <p role="status">{t.loading}</p> : <>
          <p role="status">{results.data.total} {t.results}</p>
          {!results.data.assets.length && <p>{t.empty}</p>}
          <ul className="pf-library-grid">
            {results.data.assets.map(asset => <li key={asset.id}>
              <Link href={href({ asset: asset.id })}>
                {asset.coverFileId && <img alt="" width={120} height={120} loading="lazy" src={`${prefix}/media/${asset.coverFileId}`} />}
                <strong>{asset.name}</strong><small>{familyName(asset.family)} · {statusLabel(t, asset.status)}</small>
              </Link>
            </li>)}
          </ul>
          <nav className="pf-library-pages" aria-label={t.title}>
            {results.data.page > 1 && <Link className="outline" href={href({ page: String(results.data.page - 1) })}>{t.previous}</Link>}
            {results.data.page * results.data.limit < results.data.total && <Link className="outline" href={href({ page: String(results.data.page + 1) })}>{t.next}</Link>}
          </nav>
        </>}
      </>}
    </main>
  );
}

function AssetDetail({ prefix, projectId, id, t, back }: { prefix: string; projectId: string; id: string; t: Labels; back: string }) {
  const router = useRouter();
  const params = useSearchParams();
  const [refresh, setRefresh] = useState(0);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState(false);
  const [reviewError, setReviewError] = useState(false);
  const [showStyle, setShowStyle] = useState(false);
  const url = `${prefix}/assets/${encodeURIComponent(id)}`;
  const { data, failed } = useLibraryRequest<Detail>(url, refresh);
  const selected = data?.revisions.find(revision => revision.id === params.get("revision"))
    ?? data?.revisions.find(revision => revision.id === data.asset.approvedRevisionId) ?? data?.revisions[0];
  const compared = data?.revisions.find(revision => revision.id === params.get("compare") && revision.id !== selected?.id);
  const style = useLibraryRequest<{ style: { payload: StylePayload } }>(
    showStyle && selected?.styleRevisionId ? `${prefix}/style/${selected.styleRevisionId}` : null);
  async function review(decision: "approve" | "reject" | "promote") {
    if (!data || !selected || saving || !window.confirm(t.reviewConfirm)) return;
    setSaving(true);
    setReviewError(false);
    try {
      await post(`${url}/reviews`, { decision, revisionId: selected.id, expectedActiveRevisionId: data.asset.approvedRevisionId });
      setRefresh(previous => previous + 1);
    } catch { setReviewError(true); }
    finally { setSaving(false); }
  }
  async function update(tag: string, enabled: boolean) {
    setSaving(true);
    setSaveError(false);
    try { await post(`${url}/tags`, { tag, enabled }); setRefresh(previous => previous + 1); }
    catch { setSaveError(true); }
    finally { setSaving(false); }
  }
  return <section className="pf-studio-panel pf-library-detail">
    <div className="pf-stage-heading"><h2>{data?.asset.name ?? t.title}</h2><Link className="outline" href={back}>{t.back}</Link></div>
    {failed ? <p role="alert">{t.failed}</p> : !data ? <p role="status">{t.loading}</p> : <>
      <ul className="pf-library-tags">{data.tags.map(tag => <li key={tag}>
        <button type="button" className="outline" disabled={saving} aria-label={`${t.removeTag} ${tag}`} onClick={() => void update(tag, false)}>{tag} ×</button>
      </li>)}</ul>
      <form className="pf-library-tag-form" onSubmit={event => {
        event.preventDefault();
        const form = event.currentTarget;
        const tag = String(new FormData(form).get("tag") ?? "").trim();
        if (tag && !saving) { void update(tag, true); form.reset(); }
      }}>
        <label>{t.tag}<input name="tag" required maxLength={48} /></label>
        <button className="outline" type="submit" disabled={saving}>{t.tagAdd}</button>
        {saveError && <p role="alert">{t.saveFailed}</p>}
      </form>
      {selected ? <>
        <div className="pf-library-filters">
          <label>{t.revision}<select value={selected.id} onChange={event => {
            const next = new URLSearchParams(params.toString());
            next.set("revision", event.target.value);
            router.replace(`/library?${next}`, { scroll: false });
          }}>
            {data.revisions.map(revision => <option value={revision.id} key={revision.id}>#{revision.number} · {statusLabel(t, revision.status)}</option>)}
          </select></label>
          <label>{t.compare}<select value={compared?.id ?? ""} onChange={event => {
            const next = new URLSearchParams(params.toString());
            if (event.target.value) next.set("compare", event.target.value);
            else next.delete("compare");
            router.replace(`/library?${next}`, { scroll: false });
          }}>
            <option value="">{t.none}</option>
            {data.revisions.filter(revision => revision.id !== selected.id).map(revision => <option key={revision.id} value={revision.id}>#{revision.number}</option>)}
          </select></label>
        </div>
        <div className="pf-library-revisions">
          <RevisionPreview key={selected.id} prefix={prefix} revision={selected} title={data.asset.name} t={t} />
          {compared && <RevisionPreview key={compared.id} prefix={prefix} revision={compared} title={data.asset.name} t={t} />}
        </div>
        {selected.status === "candidate" && <div className="pf-stage-actions">
          <button type="button" className="outline" disabled={saving} onClick={() => void review("approve")}>{t.approve}</button>
          <button type="button" className="outline" disabled={saving} onClick={() => void review("reject")}>{t.reject}</button>
        </div>}
        {selected.status === "approved" && selected.id !== data.asset.approvedRevisionId && (
          <button type="button" className="outline" disabled={saving} onClick={() => void review("promote")}>{t.promote}</button>
        )}
        {reviewError && <p role="alert">{t.reviewFailed}</p>}
        <h3>{t.dependencies}</h3>
        {data.lineage[selected.id]?.length ? <ul>
          {data.lineage[selected.id].map((ref, index) => <li key={`${ref.revisionId}:${index}`}>
            <Link href={`/library?${new URLSearchParams({ project: projectId, asset: ref.assetId, revision: ref.revisionId })}`}>
              {ref.assetName} · #{ref.number}
            </Link> · {ref.role}
          </li>)}
        </ul> : <p>{t.noDependencies}</p>}
        {selected.styleRevisionId && <details onToggle={event => setShowStyle(event.currentTarget.open)}>
          <summary>{t.style}</summary>
          {style.failed ? <p role="alert">{t.failed}</p> : style.data
            ? <pre>{JSON.stringify(style.data.style.payload, null, 2)}</pre> : <p role="status">{t.loading}</p>}
        </details>}
        <details><summary>{t.parameters}</summary><pre>{JSON.stringify(selected.payload, null, 2)}</pre></details>
        <details><summary>{t.details}</summary><pre>{JSON.stringify({ origin: selected.origin, styleRevision: selected.styleRevisionId,
          digest: selected.payloadDigest, report: selected.technicalReport }, null, 2)}</pre></details>
      </> : <p>{t.emptyStatus}</p>}
    </>}
  </section>;
}

function RevisionPreview({ prefix, revision, title, t }: { prefix: string; revision: Detail["revisions"][number]; title: string; t: Labels }) {
  const { locale } = useWorkspace();
  const file = revision.files.find(item => item.mime === "image/png" && item.role === "normalized") ?? revision.files.find(item => item.mime === "image/png");
  const metadata = revision.files.find(item => item.role === "metadata");
  const preview = useLibraryRequest<{ preview?: PreviewData }>(metadata ? `${prefix}/media/${metadata.id}` : null);
  const source = file ? `${prefix}/media/${file.id}` : null;
  const layerSheet = preview.data?.preview?.kind === "layers" ? revision.files.find(item => item.role === "layers") : undefined;
  const previewFile = layerSheet ?? file;
  const image = { title, width: Number(previewFile?.metadata.width ?? 192), height: Number(previewFile?.metadata.height ?? 192) };
  return <div className="pf-library-revision">
    <h3>{t.revision} #{revision.number} · {statusLabel(t, revision.status)}</h3>
    {previewFile ? <div className="canvas"><AssetPreview image={image} src={`${prefix}/media/${previewFile.id}`}
      preview={preview.data?.preview} t={previewCopy[locale]} /></div> : <p>{t.noPreview}</p>}
    {revision.status === "approved" ? <>
      {source && <ImageDownloads key={source} media={source} name={`pixelforge-${revision.id}`} t={studioCopy[locale]} />}
      {metadata && <a className="outline" href={`${prefix}/media/${metadata.id}/download?format=json&name=${revision.id}`}>{t.metadata}</a>}
      {revision.files.filter(item => item.role === "atlas" || item.role === "layers").map(item => <a className="outline" key={item.id}
        href={`${prefix}/media/${item.id}/download?format=png&name=${revision.id}-${item.role}`}>{item.role === "atlas" ? t.atlas : t.layers}</a>)}
    </> : <p>{t.blockedExport}</p>}
  </div>;
}
