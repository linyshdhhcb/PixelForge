"use client";

import Link from "next/link";
import { useState } from "react";
import type { SlotOutput } from "../../../src/contracts/asset-plan";
import { AssetCheckbox } from "../asset-plan-panel";
import { studioCopy } from "../studio-copy";
import { ImageDownloads } from "../studio-downloads";
import { post } from "../workspace-api";
import { WorkspaceIcon as Icon } from "../workspace-icon";
import { media, useProjectWorkspace } from "./shell";
import { Empty, errorCode, FrameStrip, Metrics, NextAction, Notice, PageHeading, Panel, profileIcon, profileLabel, scopeQuery, State, Thumb, useProjectQuery, useRemote } from "./ui";

type ExportView = {
  id: string; state: string; createdAt: string; fileName: string | null; bytes: number | null; zipSha256: string | null;
  revisionIds: string[]; jobId: string | null; error: unknown; downloadAvailable?: boolean;
};
type DeliveryPreview = {
  revisionIds: string[]; digest: string | null;
  problems: { code: string; revisionId: string; requiredBy: string | null }[];
  partitions: { revisionIds: string[]; dependencies: string[]; contentBytes: number;
    files: { path: string; bytes: number }[]; manifest: { entries: { revisionId: string; name: string }[] } }[];
};

export function Delivery() {
  const { t, locale, base, summary, projectId, offline, date } = useProjectWorkspace();
  const { query, replace } = useProjectQuery();
  const linked = query.get("revisionId");
  const archive = query.get("exportId");
  const [excluded, setExcluded] = useState<Set<string>>(new Set());
  const [selectAll, setSelectAll] = useState(false);
  const [preflight, setPreflight] = useState<DeliveryPreview>();
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  const [version, setVersion] = useState(0);
  const [entry, setEntry] = useState<string>();
  const { data: history } = useRemote<{ exports: ExportView[] }>(base + "/exports", version);
  const { data: packageResult, error: packageError } = useRemote<{ export: ExportView }>(archive ? base + "/exports/" + archive : null, version, archive ? 2400 : 0);
  const result = packageResult?.export;
  const unavailable = result?.state === "ready" && result.downloadAvailable === false;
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
  const selected = unique.find(item => item.artifact.revisionId === entry) ?? chosen[0];
  const queryScope = scopeQuery(summary);
  const pending = summary?.variants.filter(item => item.status === "pending" || item.hasCandidate) ?? [];
  const generating = summary?.variants.filter(item => item.status === "running" || item.status === "queued") ?? [];
  const blocked = summary?.variants.filter(item => item.status === "failed" || item.status === "blocked" || item.status === "needs_attention") ?? [];
  const excludedLinks = Boolean(linked && !unique.some(item => item.artifact.revisionId === linked));
  const sizes = new Intl.NumberFormat(locale, { maximumFractionDigits: 1 });
  const fmt = (size: number) => size < 1024 ? sizes.format(size) + " B" : sizes.format(size / 1024) + " KiB";

  function toggle(ids: string[], checked: boolean) {
    setSelectAll(true);
    setExcluded(previous => {
      const active = linked && !selectAll ? new Set(unique.filter(item => item.artifact.revisionId !== linked).map(item => item.artifact.revisionId)) : new Set(previous);
      for (const id of ids) { if (checked) active.delete(id); else active.add(id); }
      return active;
    });
    setPreflight(undefined);
  }

  async function run(action: () => Promise<void>) {
    setBusy(true); setProblem("");
    try { await action(); } catch (error) { setProblem(errorCode(error)); } finally { setBusy(false); }
  }

  function download(index: number) {
    if (!preflight?.digest) return;
    void run(async () => {
      const { export: next } = await post<{ export: ExportView }>(base + "/exports/confirm", {
        revisionIds: preflight.revisionIds, digest: preflight.digest, partition: index,
      });
      replace({ exportId: next.id });
      setVersion(value => value + 1);
    });
  }

  return <>
    <PageHeading icon="package" title={t("项目交付", "Project delivery")} status={chosen.length > 0 &&
      <span className="pw-state" data-state="ready"><Icon name="package" />{t("可预检", "Ready to validate")}</span>}>
      {t("核对采用的修订和依赖，下载素材单文件或完整资源包。", "Verify approved revisions and dependencies, then download individual files or a package.")}
    </PageHeading>
    {summary && <Metrics totals={summary.totals} />}
    {excludedLinks && <p className="pw-notice" role="alert">{t("链接中的修订不在当前可交付范围内。", "The linked revision is outside the current deliverable selection.")}</p>}
    <Panel title={t("资产包预览", "Package preview")} icon="image"
      description={t("按领域预览本次选中的已通过素材。", "Preview the selected approved assets by domain.")} accent>
      {chosen.length ? <div className="pw-preview-groups">{[...grouped].map(([profile, all]) => {
        const variants = all.filter(item => selectedRevisions.has(item.artifact.revisionId));
        if (!variants.length) return null;
        return <section className="pw-package-card" key={profile}><h3><span><Icon name={profileIcon(profile)} />{profileLabel(profile, t)}</span>
          <span className="pw-state pw-version-badge">{variants.length} {t("项", "assets")}</span></h3>
          <div className="pw-thumbs">{variants.slice(0, 8).map(item => item.artifact.preview?.kind === "animation" ?
            <FrameStrip artifact={item.artifact} count={3} key={item.id} /> : <Thumb key={item.id} fileId={item.artifact.fileId} />)}</div></section>;
      })}</div> : <Empty image="delivery-empty" message={summary ? t("选择已通过的素材后即可预检打包。", "Select approved assets to prepare a package.") :
        offline ? t("交付数据暂不可用。", "Delivery data unavailable.") : t("正在读取交付信息…", "Loading delivery…")}>
        {summary && !unique.length && <NextAction section="review" query={queryScope}>{t("返回验收", "Back to review")}</NextAction>}
      </Empty>}
    </Panel>
    {unique.length > 0 && <div className="pw-split pw-equal-panels">
      <Panel title={t("交付范围", "Delivery scope")} icon="list-check" className="pw-delivery-scope" aside={<button type="button" className="outline"
        onClick={() => { setSelectAll(true); setExcluded(new Set()); setPreflight(undefined); }}>{t("全选可交付项", "Select all deliverables")}</button>}>
        {[...grouped].map(([profile, variants]) => {
          const groupIds = variants.map(item => item.artifact.revisionId);
          const count = groupIds.filter(id => selectedRevisions.has(id)).length;
          return <div className="pw-delivery-item" key={profile}>
            <div className="pw-delivery-checkbox"><AssetCheckbox label={t("选择领域 ", "Select domain ") + profileLabel(profile, t)}
              selected={count === variants.length} partial={count > 0 && count < variants.length} disabled={busy}
              onChange={checked => toggle(groupIds, checked)} /></div>
            <details className="pw-unit">
            <summary><Icon name={profileIcon(profile)} /><strong className="pw-fill">{profileLabel(profile, t)}</strong>
              <span>{count} / {variants.length}</span></summary>
            <div className="pw-unit-body">
              {variants.map(item => <div className="pw-row" key={item.id}>
                <label className="pw-check pw-fill"><input type="checkbox" form={formId} name="revision"
                  checked={revisionIds.includes(item.artifact.revisionId)} onChange={event => toggle([item.artifact.revisionId], event.target.checked)} />
                  <Thumb fileId={item.artifact.fileId} /><span>{item.slot.spec.name} · {item.slot.spec.variant.label}</span></label>
                <button type="button" className="outline" aria-pressed={selected?.id === item.id} onClick={() => setEntry(item.artifact.revisionId)}>
                  {t("文件", "Files")}</button>
              </div>)}
            </div>
          </details></div>;
        })}
      </Panel>
      <Panel title={t("输出配置", "Output settings")} icon="settings"
        description={t("核对格式与清单后预检交付包。", "Verify the format and manifest before packaging.")}>
        <form className="pw-form" id={formId} onSubmit={event => {
          event.preventDefault();
          void run(async () => setPreflight(await post<DeliveryPreview>(base + "/exports/preview", { revisionIds })));
        }}>
          <dl className="pw-facts">
            <div><dt>{t("包格式", "Package format")}</dt><dd>portable-v1 ZIP</dd></div>
            <div><dt>{t("图像编码", "Image encoding")}</dt><dd>{t("保留源 PNG", "Original PNG")}</dd></div>
            <div><dt>{t("资源清单", "Asset manifest")}</dt><dd>manifest.json</dd></div>
            <div><dt>{t("选中修订", "Selected revisions")}</dt><dd>{revisionIds.length}</dd></div>
          </dl>
          <button className="primary" type="submit" disabled={busy || !revisionIds.length}><Icon name="scan" />{t("预检交付包", "Preview package")}</button>
        </form>
        {selected && <div className="pw-divider pw-single-download"><h3>{t("单素材下载", "Individual downloads")}</h3>
          <div className="pw-row"><Thumb fileId={selected.artifact.fileId} /><div><strong>{selected.slot.spec.name}</strong>
            <p><code>{selected.artifact.revisionId}</code></p></div></div>
          {selected.artifact.preview?.kind === "animation" && <dl className="pw-facts">
            <div><dt>{t("单帧尺寸", "Frame size")}</dt><dd>{selected.artifact.preview.frames[0]?.rect.slice(2).join(" × ")} px</dd></div>
            <div><dt>{t("精灵图集尺寸", "Sprite atlas size")}</dt><dd>{selected.artifact.width} × {selected.artifact.height} px</dd></div>
            <div><dt>{t("总时长", "Total duration")}</dt><dd>{selected.artifact.preview.frames.reduce((sum, frame) => sum + (frame.durationMs ?? 0), 0)} ms</dd></div>
          </dl>}
          <ImageDownloads media={media(projectId, selected.artifact.fileId)} name={"pixelforge-" + selected.artifact.revisionId}
            t={studioCopy[locale]} atlas={Boolean(selected.artifact.preview)} animatedGif={selected.artifact.preview?.kind === "animation" && selected.artifact.preview.frames.length > 1} segmented />
          {selected.artifact.metadataFileId && <a className="outline" href={media(projectId, selected.artifact.metadataFileId) + "/download?format=json"} download>
            {selected.artifact.preview?.kind === "animation" ? t("下载动画数据（JSON）", "Download animation data (JSON)") : t("下载素材数据", "Download asset data")}</a>}
          {selected.artifact.auxiliary?.map(file => <a className="outline" key={file.fileId} href={media(projectId, file.fileId) + "/download?format=png"} download>
            {file.key === "atlas" ? t("下载图集 PNG", "Download PNG atlas") : t("下载图层 PNG", "Download PNG layers")}</a>)}
        </div>}
      </Panel>
    </div>}
    {problem && <Notice code={problem} />}
    {unique.length > 0 && <Panel title={t("文件与清单", "Files and manifest")} icon="folder"
      description={t("核对打包路径与已登记修订。", "Verify package paths and registered revisions.")}>
      {!preflight && <p>{t("预检后将在这里显示文件目录、自动依赖与 manifest.json。", "Preview the package to see file paths, resolved dependencies, and manifest.json.")}</p>}
      {preflight && preflight.problems.length > 0 && <ul className="pw-rows">{preflight.problems.map((item, index) => <li className="pw-row" key={item.revisionId + index}>
        <code className="pw-fill">{item.revisionId}</code><Notice code={item.code} /></li>)}</ul>}
      {preflight?.partitions.map((part, index) => <section className="pw-divider" key={part.revisionIds[0]}>
        <div className="pw-row"><div className="pw-fill"><strong>{part.revisionIds.length} {t("个修订", "revisions")} · {part.files.length} {t("个文件", "files")}</strong>
          <p>{t("自动依赖", "Dependencies")} {part.dependencies.length} · {t("未压缩", "Uncompressed")} {fmt(part.contentBytes)}</p></div>
          <button type="button" className="primary" disabled={busy} onClick={() => download(index)}>
            <Icon name="download" />{t("生成 ZIP", "Build ZIP")}{preflight.partitions.length > 1 ? " " + (index + 1) : ""}</button>
        </div>
        <div className="pw-split pw-delivery-files">
          <table><thead><tr><th scope="col">{t("名称", "Name")}</th><th scope="col">{t("大小", "Size")}</th></tr></thead><tbody>
            {part.files.slice(0, 12).map(file => <tr key={file.path}><td><Icon name="folder" /><code>{file.path}</code></td><td>{fmt(file.bytes)}</td></tr>)}
          </tbody></table>
          <details open={part.manifest.entries.length < 10 ? true : undefined}><summary><Icon name="clipboard" />manifest.json</summary>
            <pre className="pw-code">{JSON.stringify(part.manifest, null, 2)}</pre></details>
        </div>
        {part.files.length > 12 && <details><summary>{t("其余文件", "More files")} · {part.files.length - 12}</summary>
          <ul className="pw-rows">{part.files.slice(12).map(file => <li className="pw-row" key={file.path}><code className="pw-fill">{file.path}</code><span>{fmt(file.bytes)}</span></li>)}</ul>
        </details>}
      </section>)}
    </Panel>}
    {archive && <Panel title={t("资源包状态", "Package status")} icon="download" accent>
      {packageError ? <Notice code={packageError} /> : !result ? <p role="status">{t("正在读取资源包…", "Loading package…")}</p> : <>
        <div className="pw-row"><strong className="pw-fill">{result.fileName ?? result.id}</strong><State value={unavailable ? "unavailable" : result.state} /></div>
        {unavailable && <p role="status">{t("资源包文件在存储中不可用，可以继续下载单素材。", "The package file is unavailable. Individual downloads are still available.")}</p>}
        {result.state === "ready" && !unavailable && <div className="pw-form">
          <p>{result.bytes !== null ? fmt(result.bytes) : ""} · SHA-256 <code>{result.zipSha256}</code></p>
          <a className="primary" href={base + "/exports/" + result.id + "/download"} download><Icon name="download" />{t("下载 ZIP", "Download ZIP")}</a>
        </div>}
        {result.state === "failed" && <><Notice code={errorCode(result.error) || "export_failed"} />
          {result.jobId && <button type="button" className="outline" disabled={busy} onClick={() => void run(async () => {
            await post(base + "/jobs/" + result.jobId + "/retry", {}); setVersion(value => value + 1);
          })}>{t("重试打包", "Retry package")}</button>}</>}
      </>}
    </Panel>}
    {history?.exports.length ? <Panel title={t("交付历史", "Delivery history")} icon="clock">
      <ul className="pw-rows">{history.exports.map(item => {
        const next = new URLSearchParams(query);
        next.set("exportId", item.id);
        return <li className="pw-row" key={item.id}><Link className="pw-fill" href={"?" + next}>{date(item.createdAt)} · {item.revisionIds.length} {t("个修订", "revisions")}</Link>
          <State value={item.state} /></li>;
      })}</ul>
    </Panel> : null}
    {summary && <div className="pw-split pw-equal-panels">
      <Panel title={t("待验收", "Pending review")} icon="sparkles" aside={<NextAction section="review" query={queryScope} primary={false}>{t("返回验收", "Back to review")}</NextAction>}>
        {pending.length ? <ul className="pw-rows">{pending.slice(0, 5).map(item =>
          <li className="pw-row" key={item.id}><Thumb fileId={item.artifact?.fileId} /><strong className="pw-fill">{item.slot.spec.name} · {item.slot.spec.variant.label}</strong>
            <State value={item.hasCandidate ? "candidate" : item.status} /></li>)}</ul> : <p>{t("当前没有待验收的素材。", "No assets are waiting for review.")}</p>}
      </Panel>
      <Panel title={t("生产状态", "Production status")} icon="settings" aside={<NextAction section="production" query={queryScope} primary={false}>{t("查看生产", "View production")}</NextAction>}>
        {generating.length || blocked.length ? <ul className="pw-rows">{[...generating, ...blocked].slice(0, 5).map(item =>
          <li className="pw-row" key={item.id}><Thumb fileId={item.artifact?.fileId} icon={profileIcon(item.slot.spec.profile)} />
            <strong className="pw-fill">{item.slot.spec.name} · {item.slot.spec.variant.label}</strong>
            <State value={item.status} /></li>)}</ul> : <p>{t("当前没有排队、运行中或受阻的素材。", "No assets are queued, running, or blocked.")}</p>}
      </Panel>
    </div>}
  </>;
}
