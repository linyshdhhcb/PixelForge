"use client";

import Link from "next/link";
import type { RuntimeSettingsView } from "../../src/contracts/runtime-settings";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { homeCopy, themes, type Theme } from "./home-copy";
import { projectDraftKey, projectIdPattern, type Project, type ProjectSummary } from "./studio-session";
import { copy as propCopy } from "./prop-copy";
import { api, post } from "./workspace-api";
import { WorkspaceIcon as Icon } from "./workspace-icon";
import { useWorkspace } from "./workspace-shell";

type Locale = keyof typeof homeCopy;
type BriefTarget = Project & { previousPlanId?: string };
type Production = "agent" | "image";
type BriefError = "requestError" | "modelMissing" | "modelFailed" | "unsupported";

const cards = ["sprout", "castle", "swords", "leaf"] as const;
const featureIcons = ["layers", "run", "mountains", "shield", "link"] as const;
const featureMarks = ["clipboard", "run", "mountains", "scan", "download"] as const;

function Cover({ theme, className = "" }: { theme: Theme; className?: string }) {
  return <span aria-hidden="true" className={`pf-cover pf-cover--${theme} ${className}`} />;
}

const timeLabel = (value: string, locale: Locale) => {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "" : new Intl.DateTimeFormat(locale, { month: "short", day: "numeric" }).format(date);
};

export function HomeDashboard() {
  const router = useRouter();
  const { locale, query, searchRequested, finishSearch } = useWorkspace();
  const [customPrompt, setCustomPrompt] = useState<string | null>(null);
  const [genre, setGenre] = useState<Theme | number | null>(null);
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [notice, setNotice] = useState(false);
  const [allProjects, setAllProjects] = useState(false);
  const [briefTarget, setBriefTarget] = useState<BriefTarget | null>(null);
  const [requestedProject, setRequestedProject] = useState<string | null>(null);
  const [briefLoading, setBriefLoading] = useState(false);
  const [planning, setPlanning] = useState(false);
  const [imageConfigured, setImageConfigured] = useState(false);
  const [production, setProduction] = useState<Production>();
  const [briefError, setBriefError] = useState<BriefError | null>(null);
  const planRequest = useRef<AbortController | null>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const t = homeCopy[locale];
  const preset = genre === null ? "" : typeof genre === "number" ? t.other[genre]?.prompt ?? "" : t.cards[genre].prompt;
  const prompt = customPrompt ?? preset;
  const briefBusy = planning || briefLoading;
  const blocked = briefBusy || Boolean(requestedProject && !briefTarget);

  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get("project");
    const controller = new AbortController();
    if (id && projectIdPattern.test(id)) {
      setRequestedProject(id);
      setBriefLoading(true);
      void api<{ project: Project; plan: { planId: string; prompt: string | null; plan: { intent: { summary: string } } } | null }>(
        `/api/v1/projects/${id}/generation/workspace`, { signal: controller.signal },
      ).then(({ project, plan }) => {
        if (controller.signal.aborted) return;
        let pending: string | null = null;
        try { pending = sessionStorage.getItem(projectDraftKey(id)); } catch {}
        setBriefTarget({ ...project, previousPlanId: plan?.planId });
        setCustomPrompt(pending ?? plan?.prompt ?? plan?.plan.intent.summary ?? "");
        input.current?.focus({ preventScroll: true });
      }).catch(() => {
        if (!controller.signal.aborted) setBriefError("requestError");
      }).finally(() => {
        if (!controller.signal.aborted) setBriefLoading(false);
      });
    }
    return () => {
      controller.abort();
      planRequest.current?.abort();
    };
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void api<RuntimeSettingsView>("/api/v1/settings", { signal: controller.signal }).then(settings => {
      if (!controller.signal.aborted) setImageConfigured(Boolean(settings.image?.modelId));
    }).catch(() => {});
    return () => controller.abort();
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void fetch("/api/v1/projects", { signal: controller.signal, cache: "no-store" }).then(async response => {
      if (!response.ok) throw new Error("projects");
      const { projects: fetched } = await response.json() as { projects: ProjectSummary[] };
      if (controller.signal.aborted) return;
      setProjects(fetched);
      setLoaded(true);
    }).catch(() => { if (!controller.signal.aborted) setNotice(true); });
    return () => controller.abort();
  }, []);

  function selectGenre(next: Theme | number) {
    if (blocked) return;
    setGenre(next);
    setCustomPrompt(null);
    input.current?.focus();
  }

  function stopEditing() {
    setBriefTarget(null);
    setRequestedProject(null);
    setBriefError(null);
    setGenre(null);
    setProduction(undefined);
    setCustomPrompt(null);
    window.history.replaceState(null, "", "/#create");
    input.current?.focus({ preventScroll: true });
  }

  async function create(draftPrompt: string, theme?: Theme) {
    if (blocked || planRequest.current) return;
    if (!draftPrompt.trim()) {
      input.current?.focus();
      return;
    }
    const controller = new AbortController();
    planRequest.current = controller;
    setPlanning(true);
    setBriefError(null);
    let target = briefTarget;
    try {
      if (!target) {
        const suggested = theme && t.cards[theme].prompt === draftPrompt ? t.cards[theme].name : undefined;
        const name = suggested ?? (draftPrompt.trim().split(/[。！？.!?\n]/, 1)[0]?.slice(0, 60) || "PixelForge");
        const { project } = await post<{ project: Project }>("/api/v1/projects", { name }, undefined, controller.signal);
        target = project;
        setBriefTarget(target);
        window.history.replaceState(null, "", `/?project=${encodeURIComponent(target.id)}#create`);
      }
      try { sessionStorage.setItem(projectDraftKey(target.id), draftPrompt); } catch {}
      await post(`/api/v1/projects/${target.id}/generation/asset-plans`,
        { prompt: draftPrompt, locale, previousPlanId: target.previousPlanId, productionMode: production }, undefined, controller.signal);
      try { sessionStorage.removeItem(projectDraftKey(target.id)); } catch {}
      router.push(`/studio?project=${encodeURIComponent(target.id)}#plan`);
    } catch (failure) {
      if (controller.signal.aborted) return;
      const code = failure instanceof Error ? failure.message : "";
      setBriefError(code === "capability_missing" || code === "provider_auth" ? "modelMissing"
        : code.startsWith("provider_") ? "modelFailed" : code === "validation_failed" ? "unsupported" : "requestError");
      setPlanning(false);
      planRequest.current = null;
    }
  }

  const key = query.trim().toLocaleLowerCase(locale);
  const matches = (value: string) => value.toLocaleLowerCase(locale).includes(key);
  const filteredThemes = themes.filter(theme => {
    const { name, title, tag, detail } = t.cards[theme];
    return matches(`${name} ${title} ${tag} ${detail}`);
  });
  const filteredProjects = projects.filter(project => matches(project.name));
  const shownProjects = allProjects || key ? filteredProjects : filteredProjects.slice(0, 4);

  const searchTarget = shownProjects.length ? "projects" : "templates";
  useEffect(() => {
    if (!searchRequested || (!loaded && !notice)) return;
    document.getElementById(searchTarget)?.scrollIntoView({ block: "start" });
    finishSearch();
  }, [searchRequested, loaded, notice, searchTarget, finishSearch]);

  return (
    <div className="pf-home">
        <div className="pf-dashboard">
          <main className="pf-main">
            <section className="pf-hero" id="create" aria-labelledby="pf-title">
              <div className="pf-hero-art"><Cover theme="farm" /></div>
              <h1 id="pf-title">{t.title}<em>{t.titleAccent}</em><Icon name="sparkle" /></h1>
              <p className="pf-lead">{t.lead}</p>
              {(briefTarget || requestedProject) && <div className="pf-brief-target">
                {briefTarget && <span><Icon name="folder" />{t.editing} <strong>{briefTarget.name}</strong></span>}
                <button type="button" disabled={briefBusy} onClick={stopEditing}>{t.stopEditing}</button>
              </div>}
              <form className="pf-brief" aria-busy={briefBusy} onSubmit={event => { event.preventDefault(); void create(prompt, typeof genre === "string" ? genre : undefined); }}>
                <Icon name="sparkles" className="pf-brief-icon" />
                <textarea ref={input} aria-label={t.brief} placeholder={t.brief} value={prompt} maxLength={1200} rows={4} disabled={blocked}
                  onChange={event => setCustomPrompt(event.target.value === preset ? null : event.target.value)} />
                <div className="pf-brief-actions">
                  {imageConfigured && <label className="pf-brief-production">
                    {locale === "zh-CN" ? "生成方式" : "Production mode"}
                    <select value={production ?? ""} disabled={blocked} onChange={event => setProduction((event.target.value || undefined) as Production | undefined)}>
                      {briefTarget?.previousPlanId && <option value="">{locale === "zh-CN" ? "沿用现有方案" : "Keep current mode"}</option>}
                      <option value={briefTarget?.previousPlanId ? "agent" : ""}>{locale === "zh-CN" ? "Agent 绘制" : "Agent drawing"}</option>
                      <option value="image">{locale === "zh-CN" ? "图像模型（静态位图）" : "Image model (still bitmap)"}</option>
                    </select>
                  </label>}
                  <span>{prompt.length} / 1,200</span>
                  <button className="pf-primary" type="submit" disabled={blocked || !prompt.trim()}><Icon name="sparkles" />{planning ? propCopy[locale].reading : briefTarget ? t.updatePlan : t.start}<Icon name="arrow" /></button>
                </div>
              </form>
              {briefBusy && <p className="pf-brief-status" role="status">{planning ? t.planning : t.briefLoading}</p>}
              {briefError && <p className="pf-brief-status" data-error role="alert">{propCopy[locale][briefError]}
                {briefError === "modelMissing" && <> <Link href="/settings">{locale === "zh-CN" ? "打开模型与 Agent 设置" : "Open model and Agent settings"}</Link></>}
              </p>}
              <div className="pf-genres" role="group" aria-label={t.genres}>
                {themes.map((theme, i) => (
                  <button type="button" aria-pressed={genre === theme} key={theme} disabled={blocked} onClick={() => selectGenre(theme)}>
                    <Icon name={cards[i]!} />{t.cards[theme].title.replace(/ 模板$|模板$| template$/i, "")}
                  </button>
                ))}
                {t.other.map(({ name }, i) => (
                  <button type="button" aria-pressed={genre === i} key={i} disabled={blocked} onClick={() => selectGenre(i)}>
                    <Icon name={i ? "car" : "gamepad"} />{name}
                  </button>
                ))}
              </div>
            </section>

            <section className="pf-section" id="projects" aria-labelledby="pf-projects-title">
              <div className="pf-section-heading">
                <h2 id="pf-projects-title"><Icon name="clock" />{loaded && !projects.length ? t.examples : t.recent}</h2>
                {projects.length > 4 && <button type="button" onClick={() => setAllProjects(!allProjects)}>
                  {allProjects ? t.backRecent : t.allProjects}<Icon name="arrow" />
                </button>}
              </div>
              {notice && <p className="pf-empty" role="status">{t.backendUnavailable}</p>}
              {!loaded && !notice && <p className="pf-empty" role="status">{t.projectsLoading}</p>}
              <div className="pf-card-grid">
                {projects.length ? shownProjects.map(project => (
                  <Link className="pf-card pf-recent-card" href={`/studio?project=${encodeURIComponent(project.id)}${project.assetCount ? "#results" : ""}`} key={project.id}>
                    <span className="pf-card-art">
                      {project.coverFileId
                        ? <img className="pf-project-cover" alt="" loading="lazy" src={`/api/v1/projects/${encodeURIComponent(project.id)}/media/${encodeURIComponent(project.coverFileId)}`} />
                        : <span className="pf-cover-placeholder"><Icon name="folder" /></span>}
                    </span>
                    <span className="pf-card-body"><strong title={project.name}>{project.name}</strong>
                      <span className="pf-meta"><span><Icon name="layers" />{project.assetCount} {t.count}</span>
                        <span><Icon name="calendar" />{timeLabel(project.lastActivityAt, locale)}</span></span>
                      <span className="pf-card-action">{t.openProject}<Icon name="arrow" /></span>
                    </span>
                  </Link>
                )) : loaded && filteredThemes.map(theme => (
                  <button type="button" className="pf-card pf-recent-card" key={theme} onClick={() => selectGenre(theme)}>
                    <span className="pf-card-art"><Cover theme={theme} /></span>
                    <span className="pf-card-body"><strong>{t.cards[theme].name}</strong>
                      <span className="pf-meta"><Icon name="layers" />{t.cards[theme].detail}</span>
                      <span className="pf-card-action">{t.useTemplate}<Icon name="arrow" /></span>
                    </span>
                  </button>
                ))}
              </div>
              {loaded && key && !(projects.length ? shownProjects.length : filteredThemes.length) && <p className="pf-empty">{t.noMatches}</p>}
            </section>

            <section className="pf-section pf-template-section" id="templates" aria-labelledby="pf-templates-title">
              <div className="pf-section-heading">
                <h2 id="pf-templates-title"><Icon name="grid" />{t.templates}</h2>
              </div>
              <div className="pf-card-grid">
                {filteredThemes.map((theme) => {
                  const card = t.cards[theme];
                  return (
                    <article className="pf-card pf-template" key={theme}>
                      <div className="pf-card-art"><Cover theme={theme} /></div>
                      <div className="pf-card-body"><h3>{card.title}</h3><p>{card.detail}</p>
                        <button type="button" onClick={() => selectGenre(theme)}>{t.useTemplate}<Icon name="arrow" /></button>
                      </div>
                    </article>
                  );
                })}
              </div>
              {key && !filteredThemes.length && <p className="pf-empty">{t.noMatches}</p>}
            </section>
          </main>

          <aside className="pf-agent-column" aria-label={t.agentPanel}>
            <div className="pf-agent">
              <div className="pf-agent-title">
                <div><h2><Icon name="sparkle" />PixelForge <em>Agent</em></h2><p>{t.agentSubtitle}</p></div>
                <img alt="" src="/home/agent.png" width={108} height={108} />
              </div>
              <ul className="pf-features">
                {t.features.map(([title, blurb], i) => (
                  <li key={title}>
                    <Icon name={featureIcons[i]!} className="pf-feature-icon" />
                    <div><h3>{title}</h3><p>{blurb}</p></div>
                    {i === 2 ? <Cover theme="farm" className="pf-feature-cover" /> : <Icon name={featureMarks[i]!} className="pf-feature-mark" />}
                  </li>
                ))}
              </ul>
            </div>
          </aside>
        </div>
    </div>
  );
}
