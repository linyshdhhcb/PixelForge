"use client";
import { formatMessage, uiText } from "../../shared/i18n/locale";
import { online, sampleFile } from "../../shared/demo";

import Link from "next/link";
import { IntentLink } from "../../shared/ui/intent-link";
import dynamic from "next/dynamic";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent } from "react";
import type { LibraryPageView } from "../../../src/contracts/library-view";
import { projectIdPattern, type Project } from "../../features/projects/project-session";
import { WorkspaceIcon as Icon } from "../../shared/ui/workspace-icon";
import { useWorkspace } from "../../shared/layout/app-shell";
import { AssetCardPoster } from "./asset-card-poster";
import { copy, families, familyLabel, formLabel, statusLabel, useLibraryRequest } from "./library-data";

const filterKeys = ["q", "family", "motion", "form", "status", "tag", "page"] as const;
const AssetInspector = dynamic(() => import("./asset-inspector").then(module => module.AssetInspector), {
  loading: function InspectorLoading() {
    const { locale } = useWorkspace();
    return <div className="pf-library-panel" role="status">{copy[locale].loading}</div>;
  },
});

function libraryHref(query: URLSearchParams) {
  return query.size ? "/library?" + query : "/library";
}

function validProject(value: string | null) {
  return value && projectIdPattern.test(value) ? value : "";
}

// Keep the catalog introduction available before the URL filters or sample data load.
export function SampleLibraryHeader({ counts }: { counts: { projects: number; assets: number; animated: number; cards: number } }) {
  const { locale } = useWorkspace();
  const { projects, assets, animated, cards } = counts;
  return <header className="pf-library-header pf-library-samples">
    <div>
      <h1>{uiText(locale, "像素游戏素材库", "Pixel art game assets")}</h1>
      <p>{formatMessage(uiText(locale, "{1} 个示例项目，{0} 项素材，含 {2} 项动画。合并技能阶段后共 {3} 张卡片。无需密钥即可下载。", "{0} assets across {1} projects, including {2} animations. Grouping skill stages gives {3} cards. No key needed for downloads."), assets, projects, animated, cards)}</p>
      <IntentLink href="/starter">{uiText(locale, "在 Godot 4.3 示例中查看角色和特效", "See sprites and effects in the Godot 4.3 demo")}</IntentLink>
    </div>
  </header>;
}

export function AssetLibrary() {
  const { locale } = useWorkspace();
  const t = copy[locale];
  const router = useRouter();
  const params = useSearchParams();
  const [last,setLast]=useState("");
  useEffect(()=>{try{setLast(sessionStorage.getItem("pf:last-project")??"")}catch{}},[]);
  const [refresh, setRefresh] = useState(0);
  const [projectRefresh, setProjectRefresh] = useState(0);
  const [previewsPaused, setPreviewsPaused] = useState(false);
  const [motionAllowed, setMotionAllowed] = useState(false);
  const projects = useLibraryRequest<{ projects: Project[] }>("/api/v1/projects", projectRefresh);
  const projectId = validProject(params.get("project"));
  const explicitAsset = projectId ? params.get("asset") : null;
  const catalogProject = explicitAsset && params.has("catalogProject")
    ? validProject(params.get("catalogProject")) : projectId;
  const availableProjects = projects.data?.projects ?? [];
  const projectOptions = catalogProject && !availableProjects.some(entry => entry.id === catalogProject)
    ? [{ id: catalogProject, name: catalogProject }, ...availableProjects] : availableProjects;
  const view = params.get("view") === "list" ? "list" : "grid";
  const filters = new URLSearchParams();
  for (const key of filterKeys) {
    const value = params.get(key);
    if (value) filters.set(key, value);
  }
  const prefix = "/api/v1/projects/" + encodeURIComponent(projectId);
  const deliverySet = params.get("deliverySet");
  if(catalogProject && deliverySet && /^set_[a-zA-Z0-9]+$/.test(deliverySet)) filters.set("deliverySet",deliverySet);
  const search = new URLSearchParams(filters);
  search.set("groupSkills", "1");
  if (catalogProject) search.set("projectId", catalogProject);
  const results = useLibraryRequest<LibraryPageView>("/api/v1/assets/search?" + search, refresh);
  const listParams = new URLSearchParams(filters);
  if (catalogProject) listParams.set("project", catalogProject);
  if (view === "list") listParams.set("view", view);
  const listUrl = libraryHref(listParams);
  function tileFilterHref(target: "tileset" | "tile") {
    const next = new URLSearchParams(listParams);
    next.delete("page");
    next.delete(target === "tile" ? "family" : "form");
    next.set(target === "tile" ? "form" : "family", target);
    return libraryHref(next);
  }
  const origin = useRef<{node:HTMLAnchorElement; list:string; offset:number} | null>(null);
  useEffect(()=>{
    if(explicitAsset || !origin.current)return;
    const {node,list,offset}=origin.current;
    origin.current=null;
    if(list!==listUrl||!node.isConnected)return;
    node.focus({preventScroll:true});
    window.scrollBy({top:node.getBoundingClientRect().top-offset,behavior:"instant"});
  },[explicitAsset,listUrl]);
  const dateFormat = new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" });

  useEffect(() => {
    const preference = window.matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => setMotionAllowed(!preference.matches);
    update();
    preference.addEventListener("change", update);
    return () => preference.removeEventListener("change", update);
  }, []);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const next = new URLSearchParams();
    if (view === "list") next.set("view", view);
    for (const [key, value] of new FormData(event.currentTarget)) {
      if (typeof value === "string" && value.trim()) next.set(key, value.trim());
    }
    if(filters.has("deliverySet") && next.get("project")===catalogProject) next.set("deliverySet",filters.get("deliverySet")!);
    router.push(libraryHref(next), { scroll: false });
  }

  const hasFilters = Boolean(catalogProject) || filterKeys.some(key => key !== "page" && filters.has(key));
  const reset = new URLSearchParams();
  if (view === "list") reset.set("view", view);

  return <>
    {!online && <header className="pf-library-header">
      <h1>{t.title}{filters.has("deliverySet") && (uiText(locale, " · 交付版", " · Release"))}</h1>
      <IntentLink className="outline pf-library-import" href={projectId ? "/library/import?project=" + encodeURIComponent(projectId) : "/library/import"}>
        <Icon name="upload" />{t.importRig}
      </IntentLink>
    </header>}
    {projects.failed && <div className="pf-library-message"><p role="alert">{t.failed}</p>
      <button className="outline" type="button" onClick={() => setProjectRefresh(value => value + 1)}>{t.retry}</button>
    </div>}
    <div className="pf-library-layout" data-inspecting={Boolean(explicitAsset)}>
      <section className="pf-library-results" aria-label={t.search}>
        <form key={catalogProject + "?" + filters} className="pf-library-panel pf-library-filters" onSubmit={submit}>
          <div className="pf-library-search">
            <label>
              <span className="pf-detail-sr">{t.name}</span><Icon name="search" />
              <input name="q" type="search" maxLength={120} placeholder={t.name} defaultValue={filters.get("q") ?? ""} />
            </label>
            <button className="outline" type="submit">{t.search}</button>
          </div>
          {!catalogProject&&availableProjects.some(p=>p.id===last)&&<Link className="pf-last-project" href={libraryHref(new URLSearchParams({project:last}))}>
            <Icon name="folder"/>{uiText(locale, "上次项目", "Last project")} · {availableProjects.find(p=>p.id===last)?.name}
          </Link>}
          <div className="pf-library-facets">
            <label>{t.project}<select name="project" defaultValue={catalogProject} disabled={!projects.data}>
              <option value="">{t.allProjects}</option>
              {projectOptions.map(entry => <option key={entry.id} value={entry.id}>{entry.name}</option>)}
            </select></label>
            <label>{t.motion}<select name="motion" defaultValue={filters.get("motion") ?? ""}>
              <option value="">{t.all}</option><option value="static">{t.stillMedia}</option><option value="animated">{t.animatedMedia}</option>
            </select></label>
            <label>{t.family}<select name="family" defaultValue={filters.get("family") ?? ""}>
              <option value="">{t.all}</option>{families.map(family => <option key={family} value={family}>{familyLabel(family, locale)}</option>)}
            </select></label>
            <label>{t.status}<select name="status" defaultValue={filters.get("status") ?? ""}>
              <option value="">{t.all}</option>{(["approved", "candidate", "rejected"] as const).map(status => <option key={status} value={status}>{statusLabel(t, status)}</option>)}
            </select></label>
            <details className="pf-more-filters" open={filters.has("form")||filters.has("tag")||undefined}>
              <summary>{uiText(locale, "更多筛选", "More filters")}</summary>
            <label>{t.form}<select name="form" defaultValue={filters.get("form") ?? ""}>
              <option value="">{t.all}</option>{(["still", "clip", "tile", "layout"] as const).map(form => <option key={form} value={form}>{t[form]}</option>)}
            </select></label>
            <label>{t.tag}<input name="tag" maxLength={48} defaultValue={filters.get("tag") ?? ""} placeholder={t.all} /></label>
            </details>
          </div>
        </form>
        <div className="pf-library-panel pf-library-records">
        {results.failed ? <div className="pf-library-message"><p role="alert">{t.failed}</p>
          <button className="outline" type="button" onClick={() => setRefresh(value => value + 1)}>{t.retry}</button>
        </div> : !results.data ? <p role="status">{t.loading}</p> : <>
          <div className="pf-library-results-toolbar">
            <p role="status">{new Intl.NumberFormat(locale).format(results.data.total)} {online ? (uiText(locale, "张卡片", "cards")) : t.results}</p>
            {hasFilters && <Link className="pf-library-clear" href={libraryHref(reset)} scroll={false}>{t.clear}</Link>}
            {filters.get("family") === "tileset" && <Link className="pf-library-clear" href={tileFilterHref("tile")} scroll={false}>
              {uiText(locale, "改查单张瓦片", "Show individual tiles")}
            </Link>}
            {filters.get("form") === "tile" && <Link className="pf-library-clear" href={tileFilterHref("tileset")} scroll={false}>
              {uiText(locale, "改查瓦片集", "Show tilesets")}
            </Link>}
            {motionAllowed && results.data.assets.some(asset => asset.coverAnimationFileId) &&
              <button type="button" className="outline pf-library-playback" onClick={() => setPreviewsPaused(value => !value)}>
                {previewsPaused ? t.resumePreviews : t.pausePreviews}
              </button>}
            <div className="pf-library-view" role="group" aria-label={t.view}>
              {(["grid", "list"] as const).map(mode => {
                const query = new URLSearchParams(params);
                if (mode === "grid") query.delete("view");
                else query.set("view", mode);
                return <Link className="outline" key={mode} href={libraryHref(query)} scroll={false} prefetch={false}
                  aria-current={view === mode ? "true" : undefined} aria-label={t[mode]} title={t[mode]}>
                  <Icon name={mode} />
                </Link>;
              })}
            </div>
          </div>
          {results.data.assets.length ? <ul className="pf-library-grid" data-view={view}>
            {results.data.assets.map(asset => {
              const query = new URLSearchParams(listParams);
              query.set("catalogProject", catalogProject || "all");
              query.set("project", asset.projectId);
              query.set("asset", asset.id);
              if (filters.get("status") === "candidate" && asset.status === "candidate" && asset.revisionId) {
                query.set("revision", asset.revisionId);
              }
              const form = formLabel(t, asset.form);
              const category = [familyLabel(asset.family, locale), form].filter(Boolean).join(" · ");
              const media = "/api/v1/projects/" + encodeURIComponent(asset.projectId) + "/media/";
              const cover = asset.coverFileId ? sampleFile(media + encodeURIComponent(asset.coverFileId)) : null;
              const animation = asset.coverAnimationFileId ? sampleFile(media + encodeURIComponent(asset.coverAnimationFileId), "json") : undefined;
              const created = new Date(asset.createdAt);
              const motion = asset.motion === "animated" ? t.animatedMedia : asset.motion === "static" ? t.stillMedia : null;
              return <li key={asset.id}>
                <Link href={libraryHref(query)} prefetch={false} scroll={false}
                  onClick={event=>{origin.current={node:event.currentTarget,list:listUrl,offset:event.currentTarget.getBoundingClientRect().top};}}
                  aria-current={explicitAsset === asset.id ? "true" : undefined}>
                  <span className="pf-library-art">
                    {cover && (asset.coverFrame || animation) ? <AssetCardPoster key={cover + (animation ?? "")}
                      src={cover} crop={asset.coverFrame} metadata={animation} play={motionAllowed && !previewsPaused} />
                      : cover ? <img alt="" width={192} height={144} loading="lazy" src={cover} />
                      : <Icon name="package" />}
                    {motion && <span className="pf-library-motion" data-motion={asset.motion}>
                      <Icon name={asset.motion === "animated" ? "play" : "image"} />{motion}
                    </span>}
                  </span>
                  <span className="pf-library-card-copy">
                    <strong className="pf-card-title" title={asset.name}>{asset.name}</strong>
                    <small title={asset.projectName}><Icon name="folder" /><span>{asset.projectName}</span></small>
                    {!Number.isNaN(created.getTime()) && <small>
                      <Icon name="clock" /><time dateTime={asset.createdAt} title={t.date}>{dateFormat.format(created)}</time>
                    </small>}
                    <small className="pf-library-card-meta">
                      <span title={category}>{category}</span>
                      <span data-state={asset.status}>{statusLabel(t, asset.status)}</span>
                    </small>
                  </span>
                </Link>
              </li>;
            })}
          </ul> : <div className="pf-library-placeholder">
            <Icon name={hasFilters ? "search" : "package"} /><p>{hasFilters ? t.empty : t.noAssets}</p>
            {!online && !hasFilters && <Link className="outline" href="/studio">{t.browseProjects}</Link>}
          </div>}
          {(results.data.page > 1 || results.data.page * results.data.limit < results.data.total) &&
            <nav className="pf-library-pages" aria-label={t.pagination}>
              {results.data.page > 1 && <Link className="outline" href={"/library?" + new URLSearchParams({
                ...Object.fromEntries(listParams), page: String(results.data.page - 1),
              })}>{t.previous}</Link>}
              {results.data.total > 0 && <span>{results.data.page} / {Math.ceil(results.data.total / results.data.limit)}</span>}
              {results.data.page * results.data.limit < results.data.total && <Link className="outline" href={"/library?" + new URLSearchParams({
                ...Object.fromEntries(listParams), page: String(results.data.page + 1),
              })}>{t.next}</Link>}
            </nav>}
        </>}
        </div>
      </section>
      {explicitAsset && <AssetInspector key={projectId + "/" + explicitAsset} prefix={prefix} projectId={projectId} id={explicitAsset} t={t}
        back={listUrl} onChanged={() => setRefresh(value => value + 1)} />}
    </div>
  </>;
}
