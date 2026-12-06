"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import type { LibraryCoverFrame, LibraryPageView } from "../../../src/contracts/library-view";
import { projectIdPattern, type Project } from "../studio-session";
import { WorkspaceIcon as Icon } from "../workspace-icon";
import { useWorkspace } from "../workspace-shell";
import { AssetInspector } from "./asset-inspector";
import { copy, families, familyLabel, formLabel, statusLabel, useLibraryRequest } from "./library-data";

const filterKeys = ["q", "family", "form", "status", "tag", "page"] as const;

function coverStyle(src: string, { width, height, rect: [x, y, w, h] }: LibraryCoverFrame) {
  return {
    aspectRatio: w + " / " + h,
    width: "min(100cqw, calc(100cqh * " + (w / h) + "))",
    backgroundImage: 'url("' + src + '")',
    backgroundSize: (100 * width / w) + "% " + (100 * height / h) + "%",
    backgroundPosition: (width === w ? 0 : 100 * x / (width - w)) + "% "
      + (height === h ? 0 : 100 * y / (height - h)) + "%",
  };
}

export function AssetLibrary() {
  const { locale } = useWorkspace();
  const t = copy[locale];
  const router = useRouter();
  const params = useSearchParams();
  const [refresh, setRefresh] = useState(0);
  const [projectRefresh, setProjectRefresh] = useState(0);
  const projects = useLibraryRequest<{ projects: Project[] }>("/api/v1/projects", projectRefresh);
  const project = params.get("project") ?? projects.data?.projects[0]?.id ?? "";
  const projectId = projectIdPattern.test(project) ? project : "";
  const explicitAsset = params.get("asset");
  const view = params.get("view") === "list" ? "list" : "grid";
  const filters = new URLSearchParams();
  for (const key of filterKeys) {
    const value = params.get(key);
    if (value) filters.set(key, value);
  }
  const prefix = "/api/v1/projects/" + encodeURIComponent(projectId);
  const results = useLibraryRequest<LibraryPageView>(projectId ? prefix + "/assets/search?" + filters : null, refresh);
  const selection = explicitAsset ?? results.data?.assets[0]?.id;
  const listParams = new URLSearchParams(filters);
  if (projectId) listParams.set("project", projectId);
  if (view === "list") listParams.set("view", view);
  const listUrl = "/library?" + listParams;

  useEffect(() => {
    if (!explicitAsset || !window.matchMedia("(max-width: 1000px)").matches) return;
    const panel = document.getElementById("asset-detail");
    panel?.focus({ preventScroll: true });
    panel?.scrollIntoView({ block: "start" });
  }, [projectId, explicitAsset]);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const next = new URLSearchParams({ project: projectId });
    if (view === "list") next.set("view", view);
    for (const [key, value] of new FormData(event.currentTarget)) {
      if (typeof value === "string" && value.trim()) next.set(key, value.trim());
    }
    router.push("/library?" + next, { scroll: false });
  }

  const hasFilters = filterKeys.some(key => key !== "page" && filters.has(key));
  const reset = new URLSearchParams({ project: projectId });
  if (view === "list") reset.set("view", view);

  return <main className="pf-studio pf-studio-main pf-library">
    <header className="pf-library-header">
      <h1>{t.title}</h1>
      <label className="pf-library-project">
        <span className="pf-detail-sr">{t.project}</span><Icon name="folder" />
        <select value={projectId} disabled={!projects.data}
          onChange={event => {
            const next = new URLSearchParams({ project: event.target.value });
            if (view === "list") next.set("view", view);
            router.push("/library?" + next);
          }}>
          <option value="">{t.choose}</option>
          {projectId && !projects.data?.projects.some(entry => entry.id === projectId) && <option value={projectId}>{projectId}</option>}
          {projects.data?.projects.map(entry => <option key={entry.id} value={entry.id}>{entry.name}</option>)}
        </select>
      </label>
      <Link className="outline pf-library-import" href={projectId ? "/library/import?project=" + encodeURIComponent(projectId) : "/library/import"}>
        <Icon name="upload" />{t.importRig}
      </Link>
    </header>
    {projects.failed && <div className="pf-library-message"><p role="alert">{t.failed}</p>
      <button className="outline" type="button" onClick={() => setProjectRefresh(value => value + 1)}>{t.retry}</button>
    </div>}
    {!projectId ? (!projects.failed && <div className="pf-library-panel pf-library-placeholder">
      <Icon name="folder" /><p role="status">{!projects.data ? t.loading : projects.data.projects.length ? t.choose : t.noProjects}</p>
      {projects.data && !projects.data.projects.length && <Link className="outline" href="/studio">{t.browseProjects}</Link>}
    </div>) : <div className="pf-library-layout" data-inspecting={Boolean(explicitAsset)}>
      <section className="pf-library-panel pf-library-results" aria-label={t.search}>
        <form key={projectId + "?" + filters} className="pf-library-filters" onSubmit={submit}>
          <div className="pf-library-search">
            <label>
              <span className="pf-detail-sr">{t.name}</span><Icon name="search" />
              <input name="q" type="search" maxLength={120} placeholder={t.name} defaultValue={filters.get("q") ?? ""} />
            </label>
            <button className="outline" type="submit">{t.search}</button>
          </div>
          <div className="pf-library-facets">
            <label>{t.family}<select name="family" defaultValue={filters.get("family") ?? ""}>
              <option value="">{t.all}</option>{families.map(family => <option key={family} value={family}>{familyLabel(family, locale)}</option>)}
            </select></label>
            <label>{t.form}<select name="form" defaultValue={filters.get("form") ?? ""}>
              <option value="">{t.all}</option>{(["still", "clip", "tile", "layout"] as const).map(form => <option key={form} value={form}>{t[form]}</option>)}
            </select></label>
            <label>{t.status}<select name="status" defaultValue={filters.get("status") ?? ""}>
              <option value="">{t.all}</option>{(["approved", "candidate", "rejected", "empty"] as const).map(status => <option key={status} value={status}>{statusLabel(t, status)}</option>)}
            </select></label>
            <label>{t.tag}<input name="tag" maxLength={48} defaultValue={filters.get("tag") ?? ""} placeholder={t.all} /></label>
          </div>
        </form>
        {results.failed ? <div className="pf-library-message"><p role="alert">{t.failed}</p>
          <button className="outline" type="button" onClick={() => setRefresh(value => value + 1)}>{t.retry}</button>
        </div> : !results.data ? <p role="status">{t.loading}</p> : <>
          <div className="pf-library-results-toolbar">
            <p role="status">{new Intl.NumberFormat(locale).format(results.data.total)} {t.results}</p>
            {hasFilters && <Link className="pf-library-clear" href={"/library?" + reset} scroll={false}>{t.clear}</Link>}
            <div className="pf-library-view" role="group" aria-label={t.view}>
              {(["grid", "list"] as const).map(mode => {
                const query = new URLSearchParams(params);
                if (!query.has("project")) query.set("project", projectId);
                if (mode === "grid") query.delete("view");
                else query.set("view", mode);
                return <Link className="outline" key={mode} href={"/library?" + query} scroll={false} prefetch={false}
                  aria-current={view === mode ? "true" : undefined} aria-label={t[mode]} title={t[mode]}>
                  <Icon name={mode} />
                </Link>;
              })}
            </div>
          </div>
          {results.data.assets.length ? <ul className="pf-library-grid" data-view={view}>
            {results.data.assets.map(asset => {
              const query = new URLSearchParams(listParams);
              query.set("asset", asset.id);
              const form = formLabel(t, asset.form);
              const cover = asset.coverFileId ? prefix + "/media/" + encodeURIComponent(asset.coverFileId) : null;
              return <li key={asset.id}>
                <Link href={"/library?" + query} prefetch={false} scroll={false} aria-current={selection === asset.id ? "true" : undefined}>
                  <span className="pf-library-art">
                    {cover && asset.coverFrame ? <span className="pf-library-poster" aria-hidden="true" style={coverStyle(cover, asset.coverFrame)} />
                      : cover ? <img alt="" width={192} height={144} loading="lazy" src={cover} />
                      : <Icon name="package" />}
                    {selection === asset.id && <span className="pf-library-mark"><Icon name="check-round" /></span>}
                  </span>
                  <span className="pf-library-card-copy">
                    <strong>{asset.name}</strong>
                    <small>{familyLabel(asset.family, locale)}{form && " · " + form}</small>
                    {view === "list" && <small className="pf-library-card-status">{statusLabel(t, asset.status)}</small>}
                  </span>
                </Link>
              </li>;
            })}
          </ul> : <p className="pf-library-placeholder">{t.empty}</p>}
          {(results.data.page > 1 || results.data.page * results.data.limit < results.data.total) &&
            <nav className="pf-library-pages" aria-label={t.title}>
              {results.data.page > 1 && <Link className="outline" href={"/library?" + new URLSearchParams({
                ...Object.fromEntries(listParams), page: String(results.data.page - 1),
              })}>{t.previous}</Link>}
              {results.data.total > 0 && <span>{results.data.page} / {Math.ceil(results.data.total / results.data.limit)}</span>}
              {results.data.page * results.data.limit < results.data.total && <Link className="outline" href={"/library?" + new URLSearchParams({
                ...Object.fromEntries(listParams), page: String(results.data.page + 1),
              })}>{t.next}</Link>}
            </nav>}
        </>}
      </section>
      {selection ? <AssetInspector key={projectId + "/" + selection} prefix={prefix} projectId={projectId} id={selection} t={t}
        back={listUrl} onChanged={() => setRefresh(value => value + 1)} />
        : <aside className="pf-library-panel pf-library-inspector pf-library-placeholder">
          <Icon name="image" /><p>{t.selectAsset}</p>
        </aside>}
    </div>}
  </main>;
}
