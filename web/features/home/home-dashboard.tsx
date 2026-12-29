"use client";
import {characterBudget,type CharacterPreset} from "../../../src/contracts/character-presets";
import {ToolShelf,detectMode,modes,type Mode} from "./asset-tools";
import { online } from "../../shared/demo";

import { IntentLink as Link } from "../../shared/ui/intent-link";
import {StarterEntry} from "../starter/entry";
import type {DraftView} from "../../../src/contracts/recipe-pack";
import type { RuntimeSettingsView } from "../../../src/contracts/runtime-settings";
import type { PixelEnginePreference, PlanIR, VoxelRequest } from "../../../src/contracts/asset-plan";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { homeCopy, type Theme } from "./home-copy";
import { useSampleEditor } from "../sample-editor/entry";
import { CreationGuide, example, Inspiration, type Genre } from "./inspiration";
import { projectDraftKey, projectIdPattern, type Project, type ProjectSummary } from "../projects/project-session";
import { updateProjectList } from "../projects/project-management";
import { ProjectCard } from "../projects/project-card";
import { useAsepriteAvailability } from "../projects/pixel-engine-select";
import { launchSummary } from "./launch-summary";
import { HomePixelEnginePicker } from "./home-pixel-engine-picker";
import { useVoxelAvailability, voxelCopy, voxelFromSpec, VoxelOptions } from "../projects/voxel-options";
import { creationLink, rememberSubmission } from "../projects/automatic-creation";
import { startProjectPlanning } from "../projects/project-planning";
import { copy as propCopy } from "../../shared/copy/prop-copy";
import { ApiError, api, post } from "../../shared/api-client";
import { WorkspaceIcon as Icon } from "../../shared/ui/workspace-icon";
import { useWorkspace } from "../../shared/layout/app-shell";

const gamesBase = process.env.NEXT_PUBLIC_PAGES_BASE ?? "/PixelForge";
const games = [
  { slug: "yimu-xiantian", zh: "一亩仙田", en: "Yimu Xiantian", detail: "种田 · 炼丹 · 修仙", english: "Farming · Alchemy" },
  { slug: "gangtie-yujin", zh: "钢铁余烬", en: "Steel Embers", detail: "机甲 · 炮台 · 塔防", english: "Mech · Tower defense" },
  { slug: "shenyuan-mojian", zh: "深渊魔剑", en: "Abyss Blade", detail: "魔剑 · 地牢 · 十层挑战", english: "Dungeon · Action RPG" },
];

const newBriefKey = "pixelforge:new-project:brief";
function readNewBrief() {
  try { return sessionStorage.getItem(newBriefKey); } catch { return null; }
}

function saveNewBrief(value: string) {
  try {
    if (value) sessionStorage.setItem(newBriefKey, value);
    else sessionStorage.removeItem(newBriefKey);
  } catch { /* The editor remains usable with browser storage disabled. */ }
}

type BriefTarget = Project & { previousPlanId?: string; voxel?: VoxelRequest };
type Production = "agent" | "image";

const heroIntroKey = "pixelforge:home-hero-intro";

export function HomeDashboard() {
  const router = useRouter();
  const { locale, localTools, query, clearSearch, searchRequested, finishSearch } = useWorkspace();
  const [customPrompt, setCustomPrompt] = useState<string | null>(null);
  const [genre, setGenre] = useState<Genre | null>(null);
  const [heroIntro, setHeroIntro] = useState(false);
  const [templatePulse, setTemplatePulse] = useState(0);
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [canManage, setCanManage] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [notice, setNotice] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [briefTarget, setBriefTarget] = useState<BriefTarget | null>(null);
  const [requestedProject, setRequestedProject] = useState<string | null>(null);
  // The server cannot read the tab's draft. Enable input only after restoring it.
  const [draft,setDraft]=useState<DraftView>();
  const [modelReady,configured]=useState<boolean>();
  const [briefLoading, setBriefLoading] = useState(true);
  const [canvas,setCanvas]=useState(false);
  useEffect(()=>{try{setCanvas(localStorage.getItem("pf:use-canvas")==="1")}catch{}},[]);
  const [submitting, setSubmitting] = useState(false);
  const [imageConfigured, setImageConfigured] = useState(false);
  const [production, setProduction] = useState<Production>();
  const [voxelChoice, setVoxelChoice] = useState<VoxelRequest>();
  const offerVoxel = useVoxelAvailability(localTools && !draft);
  const voxel = offerVoxel ? voxelChoice : undefined;
  // A restored 3D plan must never silently turn into a 2D order during the capability probe.
  const unavailableVoxel = !!voxelChoice && !offerVoxel;
  const previousPlanId = Boolean(briefTarget?.voxel) === Boolean(voxel) ? briefTarget?.previousPlanId : undefined;
  const [engineOverride, setEngineOverride] = useState<PixelEnginePreference>();
  const { available: asepriteAvailable, whenReady } = useAsepriteAvailability(localTools);
  const [briefError, setBriefError] = useState("");
  const [counts, setCounts] = useState<{ expected: number; listed: number }>();
  const [displaced, setDisplaced] = useState<string | null>(null);
  const createRequest = useRef<AbortController | null>(null);
  const lastSubmission = useRef<{ payload: string; key: string } | null>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const t = homeCopy[locale];
  const preset = genre === null ? "" : example(locale, genre).prompt;
  const prompt = customPrompt ?? preset;
  const [tool,openTool]=useState<Mode>();
  const [regular,setRegular]=useState<string>();
  const [reviewReady,setReviewReady]=useState(false);
  const [joint,setJoint]=useState<CharacterPreset|"">("");
  const [planFirst,setPlanFirst]=useState(false);
  const allowTools=localTools&&!draft&&!requestedProject&&!voxel;
  const mode=allowTools&&regular!==prompt?detectMode(prompt):undefined;
  const briefBusy = submitting || briefLoading;
  const blocked = briefBusy || Boolean(requestedProject && !briefTarget);
  const sample = useSampleEditor(locale === "zh-CN", blocked);
  const showPixelEngine = localTools && !briefTarget && !voxel && production !== "image";
  const canReview = (allowTools || !!voxel) && !mode;
  const pixelEngine = engineOverride ?? (asepriteAvailable === undefined ? undefined : asepriteAvailable ? "aseprite" : "auto");
  const offerJoint=allowTools&&!mode&&showPixelEngine&&!planFirst;
  const useJoint=offerJoint&&!!joint&&reviewReady;
  const manual = canReview && planFirst;
  const setupRequired = draft && !modelReady && !(production === "image" && imageConfigured);
  const summary = !unavailableVoxel && !online && !mode && !setupRequired
    ? launchSummary({
        zh: locale === "zh-CN", manual, voxel, joint: useJoint && joint ? joint : undefined,
        mode: production ?? (previousPlanId ? "inherit" : "agent"),
      })
    : undefined;
  const submitLabel = setupRequired ? t.setup
    : useJoint ? (locale === "zh-CN" ? "生成角色动画" : "Generate character animations")
    : mode ? (locale === "zh-CN" ? "打开" + modes[mode][0] : "Open " + modes[mode][1])
    : online ? (locale === "en" ? "Open PixelBolt" : "进入 PixelBolt 生成")
    : briefTarget ? t.updatePlan : t.start;

  useEffect(() => {
    if (!window.matchMedia("(prefers-reduced-motion: no-preference)").matches) return;
    try {
      if (sessionStorage.getItem(heroIntroKey)) return;
      sessionStorage.setItem(heroIntroKey, "1");
    } catch {}
    setHeroIntro(true);
  }, []);

  useEffect(() => {
    if (online) {
      setCustomPrompt(readNewBrief());
      setBriefLoading(false);
      return;
    }
    const id = new URLSearchParams(window.location.search).get("project");
    const controller = new AbortController();
    const params=new URLSearchParams(window.location.search),source=params.get("from"),copy=params.get("draft");
    if(!id&&source&&projectIdPattern.test(source)&&copy&&/^draft_[a-f0-9]{32}$/.test(copy)){
      void api<DraftView>("/api/v1/projects/"+source+"/recipes/draft/"+copy,{signal:controller.signal}).then(result=>{
        if(controller.signal.aborted)return;
        setDraft(result);
        let text=result.request;
        try{text=sessionStorage.getItem(copy)??text}catch{}
        setCustomPrompt(text);
      }).catch(()=>{if(!controller.signal.aborted)setBriefError("request")}).finally(()=>{if(!controller.signal.aborted)setBriefLoading(false)});
    }else if (id && projectIdPattern.test(id)) {
      setRequestedProject(id);
      setBriefLoading(true);
      void api<{ project: Project; plan: { planId: string; prompt: string | null; plan: PlanIR } | null }>(
        `/api/v1/projects/${id}/generation/workspace`, { signal: controller.signal },
      ).then(({ project, plan }) => {
        if (controller.signal.aborted) return;
        let pending: string | null = null;
        try { pending = sessionStorage.getItem(projectDraftKey(id)); } catch {}
        const priorVoxel = voxelFromSpec(plan?.plan.slots?.[0]?.spec);
        setBriefTarget({ ...project, previousPlanId: plan?.planId, voxel: priorVoxel });
        setVoxelChoice(priorVoxel);
        setCustomPrompt(pending ?? plan?.prompt ?? plan?.plan.intent.summary ?? "");
        input.current?.focus({ preventScroll: true });
      }).catch(() => {
        if (!controller.signal.aborted) setBriefError("request");
      }).finally(() => {
        if (!controller.signal.aborted) setBriefLoading(false);
      });
    } else {
      setCustomPrompt(readNewBrief());
      setBriefLoading(false);
    }
    return () => {
      controller.abort();
      createRequest.current?.abort();
    };
  }, []);

  useEffect(() => {
    if (!localTools) return;
    const controller = new AbortController();
    void api<RuntimeSettingsView>("/api/v1/settings", { signal: controller.signal }).then(settings => {
      if (!controller.signal.aborted) {
        setReviewReady(settings.characterReviewAvailable===true);
        setImageConfigured(Boolean(settings.image?.modelId));
        configured(settings.agent?.mode==="local"||Boolean(settings.chat?.modelId));
      }
    }).catch(() => {});
    return () => controller.abort();
  }, [localTools]);

  useEffect(() => {
    const controller = new AbortController();
    setNotice(false);
    void api<{ projects: ProjectSummary[]; canManage?: boolean }>("/api/v1/projects", { signal: controller.signal }).then(({ projects: fetched, canManage }) => {
      if (controller.signal.aborted) return;
      setProjects(fetched);
      setCanManage(canManage !== false);
      setLoaded(true);
    }).catch(() => { if (!controller.signal.aborted) setNotice(true); });
    return () => controller.abort();
  }, [refresh]);

  function focusBrief() {
    const editor = input.current;
    if (!editor) return;
    editor.focus({ preventScroll: true });
    editor.scrollIntoView({ block: "nearest" });
  }

  function selectGenre(next: Genre, pointer: boolean) {
    if (blocked) return;
    if (customPrompt?.trim()) setDisplaced(customPrompt);
    // A settings detour should keep a first template, without replacing a user's own draft.
    else if (!displaced && !draft && !requestedProject) saveNewBrief(example(locale, next).prompt);
    setBriefError("");
    setGenre(next);
    setCustomPrompt(null);
    focusBrief();
    if (pointer) setTemplatePulse(current => current + 1);
  }

  function stopEditing() {
    setBriefTarget(null);
    setRequestedProject(null);
    setBriefError("");
    setGenre(null);
    setProduction(undefined);
    setVoxelChoice(undefined);
    setPlanFirst(false);
    setDisplaced(null);
    setCustomPrompt(readNewBrief());
    window.history.replaceState(null, "", "/#create");
    input.current?.focus({ preventScroll: true });
  }

  async function cancelCopy(){
    if(!draft||blocked)return;
    setBriefLoading(true);
    try{
      await api("/api/v1/projects/"+draft.projectId+"/recipes/draft/"+draft.draftId,{method:"DELETE"});
      try{sessionStorage.removeItem(draft.draftId)}catch{}
      setDraft(undefined);setCustomPrompt(readNewBrief());setGenre(null);setDisplaced(null);
      window.history.replaceState(window.history.state,"","/#create");
    }catch{setBriefError("request")}finally{setBriefLoading(false)}
  }
  async function create(draftPrompt: string, theme?: Theme) {
    if (unavailableVoxel || blocked || createRequest.current) return;
    if (online) {
      try { sessionStorage.setItem("pixelforge:online-brief", draftPrompt); }
      catch { setBriefError("request"); return; }
      router.push("/studio");
      return;
    }
    if (draft && setupRequired) {
      router.push("/settings?from="+draft.projectId+"&draft="+draft.draftId);return;
    }
    if(useJoint && draftPrompt.trim().length>300){
      setBriefError("character_length");
      return;
    }
    if (!draftPrompt.trim()) {
      input.current?.focus();
      return;
    }
    const controller = new AbortController();
    createRequest.current = controller;
    setSubmitting(true);
    setBriefError("");
    setCounts(undefined);
    const brief = { ...(useJoint&&joint?{characterPreset:joint}:{}), prompt: draftPrompt, locale, previousPlanId,
      ...(voxel ? { voxel, productionMode: "agent" as const } : { productionMode: production }) };

    try {
      let project = briefTarget;
      let autoProduction: boolean | undefined;
      let creationId: string | undefined;
      if (project) {
        if (!manual) ({ autoProduction, creationId } = await post<{ autoProduction?: boolean; creationId?: string }>(
          `/api/v1/projects/${project.id}/release/intake`, { ...brief, autoGenerate: true },
          rememberSubmission(lastSubmission, { projectId: project.id, brief }), controller.signal));
      } else {
        const suggested = theme && t.cards[theme].prompt === draftPrompt ? t.cards[theme].name : undefined;
        const quoted=draftPrompt.match(/[「《“"]([^」》”"\n]{1,36})[」》”"]/u)?.[1]?.trim();
        const name = suggested ?? (quoted||Array.from(draftPrompt.trim().split(/[，,。！？.!?\n]/,1)[0]??"").slice(0,36).join("").trim()||"PixelForge");
        // Enter can precede the local engine probe. Await that same request, keeping the submitted prompt locked.
        const engine = useJoint?"pixelbolt":showPixelEngine ? pixelEngine ?? (await whenReady() ? "aseprite" : "auto") : "auto";
        if (controller.signal.aborted) return;
        const payload = { name, brief, autoGenerate: !manual, ...(manual && { planFirst: true }), ...(engine !== "auto" && { pixelEnginePreference: engine }) };
        ({ project, autoProduction, creationId } = await post<{ project: Project; autoProduction?: boolean; creationId?: string }>(
          "/api/v1/projects/launch", payload, rememberSubmission(lastSubmission, payload), controller.signal));
      }
      if (controller.signal.aborted) return;
      if (!autoProduction && !creationId) startProjectPlanning(project.id, brief);
      if(draft){try{sessionStorage.removeItem(draft.draftId)}catch{}}
      else if (!briefTarget) saveNewBrief("");
      router.push(creationLink(project.id, { creationId, autoProduction }, localTools && canvas && !manual));
    } catch (error) {
      if (controller.signal.aborted) return;
      setBriefError(error instanceof Error ? error.message : "request");
      const { expected, listed } = error instanceof ApiError ? error.details ?? {} : {};
      if (typeof expected === "number" && typeof listed === "number" && Number.isSafeInteger(expected)
        && Number.isSafeInteger(listed) && expected > 0 && listed >= 0 && expected !== listed) {
        setCounts({ expected, listed });
      }
      setSubmitting(false);
      createRequest.current = null;
    }
  }

  const submitError = voxel && briefError === "validation_failed" ? voxelCopy[locale].error :
    briefError==="character_length" ? (locale==="zh-CN"?"请将角色描述缩短至 300 字以内":"Keep the description under 300 characters.") : briefError === "coverage_incomplete" || briefError === "validation_failed"
    ? (locale === "zh-CN" ? "请核对清单数量、编号和每行的名称与规格。" : "Check the list count, numbering, and each item's name and brief.")
    : briefError === "revision_conflict"
      ? (locale === "zh-CN" ? "此项目已有发布清单。请在项目中查看进度，或新建项目提交另一份清单。" :
        "This project already has a release inventory. View its progress or create a project for a different list.")
      : propCopy[locale].requestError;

  const key = query.trim().toLocaleLowerCase(locale);
  const matches = (value: string) => value.toLocaleLowerCase(locale).includes(key);
  const filteredGames = games.filter(game => matches(Object.values(game).join(" ")));
  const filteredProjects = projects.filter(project => matches(project.name));
  const shownProjects = key ? filteredProjects : filteredProjects.slice(0, 4);

  const searchTarget = shownProjects.length || !filteredGames.length ? "projects" : "games";
  useEffect(() => {
    if (!searchRequested || (!loaded && !notice)) return;
    const target = document.getElementById(searchTarget);
    target?.focus({ preventScroll: true });
    target?.scrollIntoView({ block: "start" });
    finishSearch();
  }, [searchRequested, loaded, notice, searchTarget, finishSearch]);

  return (
    <div className="pf-home">
        <div className="pf-dashboard">
          <main className="pf-main">
            <section className="pf-hero" id="create" aria-labelledby="pf-title">
              <div className="pf-hero-art" data-intro={heroIntro || undefined} onAnimationEnd={() => setHeroIntro(false)}>
                <img src="/home/forge.webp" alt="" width={1774} height={887} fetchPriority="high" />
              </div>
              <div className="pf-hero-content">
                <h1 id="pf-title">{online ? t.onlineTitle : <>{t.title}<em>{t.titleAccent}</em></>}</h1>
                <p className="pf-lead">{online ? t.onlineLead : t.lead}</p>
                {draft&&<div className="pf-starter-row">
                  <strong>{locale==="zh-CN"?"配方草稿 · 将创建新项目":"Recipe draft · Creates a new project"}</strong>
                  {!modelReady&&<Link className="pf-recipe-btn" href={"/settings?from="+draft.projectId+"&draft="+draft.draftId}>{locale==="zh-CN"?"配置模型或本地 Agent":"Set up a model or local Agent"}</Link>}
                  <button type="button" disabled={blocked} className="pf-recipe-btn" onClick={cancelCopy}>{locale==="zh-CN"?"取消草稿":"Discard draft"}</button>
                </div>}
                <form className="pf-brief" aria-busy={briefBusy} onSubmit={event => { event.preventDefault(); if(mode){openTool(mode);return} void create(prompt, typeof genre === "string" ? genre : undefined); }}>
                  {templatePulse > 0 && <span key={templatePulse} className="pf-brief-template-pulse" aria-hidden="true" />}
                  <div className="pf-brief-heading" data-local={localTools && !draft || undefined}>
                    {offerVoxel && <VoxelOptions locale={locale} value={voxel} disabled={blocked} onChange={value => {
                      setVoxelChoice(value);
                      setBriefError("");
                      if (value) {
                        setJoint("");
                        setProduction(undefined);
                        if (genre !== null && customPrompt === null) {
                          setCustomPrompt(displaced ?? "");
                          if (!requestedProject) saveNewBrief(displaced ?? "");
                          setDisplaced(null);
                        }
                        setGenre(null);
                      }
                    }} />}
                    <div className="pf-brief-hint" id="pf-editor-hint">
                      <span className="pf-brief-keys"><kbd>Enter</kbd> {t.submitKey} <kbd>Shift + Enter</kbd> {t.newlineKey}</span>
                      <span hidden={offerVoxel && !prompt && !useJoint} data-limit={useJoint && prompt.trim().length > 300 || undefined}>
                        {useJoint ? prompt.trim().length + " / 300" : prompt.length} {t.chars}
                      </span>
                    </div>
                  </div>
                  <textarea ref={input} aria-label={t.brief} name="brief" aria-describedby="pf-editor-hint" placeholder={voxel ? voxelCopy[locale].placeholder : t.placeholder} value={prompt} rows={3} disabled={blocked} enterKeyHint="send"
                    onKeyDown={event => {
                      if (event.key !== "Enter" || event.shiftKey || event.altKey || event.ctrlKey || event.metaKey) return;
                      // Some browsers report the final IME keydown with keyCode 229 after composition ends.
                      if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
                      event.preventDefault();
                      if (!event.repeat && !blocked && prompt.trim()) event.currentTarget.form?.requestSubmit();
                    }}
                    onChange={event => {
                      const value = event.target.value;
                      setCustomPrompt(value === preset ? null : value);
                      setDisplaced(null);
                      setBriefError("");
                      if(draft){try{sessionStorage.setItem(draft.draftId,value)}catch{}}
                      else if (!requestedProject && !briefTarget) saveNewBrief(value);
                    }} />
                  <div className="pf-brief-actions">
                    {mode&&<>
                      <button type="button" className="pf-restore-brief" onClick={()=>setRegular(prompt)}>{locale==="zh-CN"?"改用常规生成":"Use standard generation"}</button></>}
                    {localTools&&!mode&&!manual&&<button className="pf-restore-brief" type="button" aria-pressed={canvas} disabled={blocked}
                      onClick={()=>{setCanvas(!canvas);try{localStorage.setItem("pf:use-canvas",canvas?"0":"1")}catch{}}}>
                      <Icon name={canvas ? "check-round" : "infinity"}/>{locale==="zh-CN"?"画布模式":"Canvas"}</button>}
                    {!mode&&showPixelEngine && <HomePixelEnginePicker value={useJoint?"pixelbolt":pixelEngine} available={asepriteAvailable}
                      onChange={setEngineOverride} disabled={blocked||useJoint} zh={locale === "zh-CN"} />}
                    {displaced && <button type="button" className="pf-restore-brief" disabled={blocked} onClick={() => {
                      setCustomPrompt(displaced);
                      setGenre(null);
                      setDisplaced(null);
                      setBriefError("");
                      focusBrief();
                    }}>{locale === "zh-CN" ? "恢复原输入" : "Restore draft"}</button>}
                    {!mode&&!voxel&&imageConfigured && <label className="pf-brief-production">
                      <span>{locale === "zh-CN" ? "生成方式" : "Production mode"}</span>
                      <select value={production ?? ""} disabled={blocked} onChange={event => setProduction((event.target.value || undefined) as Production | undefined)}>
                        {previousPlanId && <option value="">{locale === "zh-CN" ? "沿用现有方案" : "Keep current mode"}</option>}
                        <option value={previousPlanId ? "agent" : ""}>{locale === "zh-CN" ? "Agent 绘制" : "Agent drawing"}</option>
                        <option value="image">{locale === "zh-CN" ? "图像模型（静态位图）" : "Image model (still bitmap)"}</option>
                      </select>
                    </label>}
                    <div className="pf-brief-buttons">
                      {(briefTarget || requestedProject) && <span title={t.stopEditing}>
                        <button className="pf-brief-cancel" type="button" aria-label={t.stopEditing} disabled={briefBusy} onClick={stopEditing}>
                          <Icon name="close" />
                        </button>
                      </span>}
                      <span title={submitting ? t.submitting : submitLabel}>
                        <button className="pf-brief-submit" type="submit" aria-label={summary ? submitLabel+" · "+summary.label : submitLabel}
                          aria-describedby={summary ? "pf-launch-summary" : undefined}
                          data-submitting={submitting || undefined} disabled={unavailableVoxel || blocked || !prompt.trim()}>
                          {submitting ? t.submitting : submitLabel}
                          {submitting ? <Icon name="loader" className="pf-brief-submit-loader" />
                            : <Icon name="arrow" className="pf-brief-send-arrow" />}
                        </button>
                      </span>
                    </div>
                  </div>
                  {unavailableVoxel && <p className="pf-brief-status" role="alert">
                    {locale==="zh-CN" ? "尚未确认本地 3D 功能可用。请检查服务后刷新，原需求已保留。"
                      : "Local 3D support is unconfirmed. Check the service and reload. Your brief is preserved."}
                  </p>}
                  {summary && <div className="pf-launch-summary" id="pf-launch-summary" aria-live="polite" aria-atomic="true">
                    <span><strong>{summary.label}</strong> · {summary.output}</span>
                    <span>{summary.usage}</span>
                  </div>}
                </form>
                <div className="pf-launch-options">
                {canReview && <label className="pf-launch-mode">
                  <input type="checkbox" checked={planFirst} disabled={blocked||useJoint} onChange={event=>setPlanFirst(event.target.checked)}/>
                  {locale==="zh-CN"?"先确认方案":"Review plan first"}
                </label>}
                {offerJoint && reviewReady && <label className="pf-launch-mode">
                  {locale==="zh-CN"?"角色动画":"Character animation"}
                  <select value={joint} disabled={blocked} onChange={e=>setJoint(e.target.value as CharacterPreset|"")}>
                    <option value="">{locale==="zh-CN"?"按描述规划":"From brief"}</option>
                    <option value="idle-four">{locale==="zh-CN"?"四向待机":"Four idle views"}</option>
                    <option value="idle-eight">{locale==="zh-CN"?"八向待机":"Eight idle views"}</option>
                    <option value="combat-four">{locale==="zh-CN"?"四向待机、步行、攻击":"Four views · idle, walk, attack"}</option>
                  </select>
                </label>}
                {useJoint && joint && <small>
                  {locale==="zh-CN"?"单角色 · 64×64 · 含一次返修与复核，最多 "+characterBudget(joint).maxModelRuns+" 次调用":
                    "One 64×64 actor · "+characterBudget(joint).maxModelRuns+" calls maximum including one repair and review"}
                </small>}
                {offerJoint && !reviewReady && <details className="pf-animation-help">
                  <summary>{locale==="zh-CN"?"角色动画":"Character animation"}<Icon name="chevron-down" /></summary>
                  <p>{locale==="zh-CN"?"使用四向或八向动作预设，需要本地 Codex 视觉复核。":"Four- and eight-view presets require local Codex visual review."}</p>
                  <Link href="/settings" className="pf-model-help">{locale==="zh-CN"?"配置视觉复核":"Set up visual review"}<Icon name="chevron-right" /></Link>
                </details>}
                {localTools && !draft && !mode && modelReady === false && production !== "image" && <Link href="/settings" className="pf-model-help">
                  <Icon name="settings" />{t.setupHint}
                </Link>}
                </div>
                <span className="pf-brief-announcement" role="status">{submitting ? t.submitting : ""}</span>
                {requestedProject && briefLoading && <p className="pf-brief-status" role="status">{t.briefLoading}</p>}
                {briefError && <p className="pf-brief-status" data-error role="alert">
                  {counts && (briefError === "coverage_incomplete" || briefError === "validation_failed") &&
                    (locale === "zh-CN" ? "要求 " + counts.expected + " 项，识别到 " + counts.listed + " 项。" :
                      "Requested " + counts.expected + " items, found " + counts.listed + ". ")}
                  {submitError}
                </p>}
              </div>
            </section>
            {!online && <div className="pf-quick-actions">
              {allowTools && <ToolShelf prompt={prompt} projects={projects} mode={tool} choose={openTool} suggested={mode} disabled={blocked} zh={locale==="zh-CN"}/>}
              {allowTools && sample.button}
              {sample.dialog}
              <CreationGuide locale={locale} localTools={localTools}/>
            </div>}
            {!voxel && <Inspiration locale={locale} active={customPrompt === null ? genre : null} disabled={blocked} choose={selectGenre} />}

            <section className="pf-section" id="projects" tabIndex={-1} aria-labelledby="pf-projects-title">
              <div className="pf-section-heading">
                <h2 id="pf-projects-title"><Icon name="clock" />{t.recent}</h2>
                {(online || localTools)&&loaded&&!requestedProject&&!draft&&<StarterEntry demo={projects.some(p=>p.sample==="demo")}/>}
                {projects.length > 0 && <Link href="/studio">{t.allProjects}<Icon name="arrow" /></Link>}
              </div>
              {notice && <div className="pf-empty" role="status">{t.backendUnavailable}
                <button type="button" onClick={() => setRefresh(value => value + 1)}><Icon name="refresh" />{locale === "zh-CN" ? "重试" : "Retry"}</button>
              </div>}
              {!loaded && !notice && <p className="pf-empty" role="status">{t.projectsLoading}</p>}
              <div className="pf-card-grid">
                {shownProjects.map(project => (
                  <ProjectCard key={project.id} project={project} locale={locale} changed={canManage ? (id, name) => {
                    setProjects(current => updateProjectList(current, id, name));
                    if (briefTarget?.id === id) {
                      if (name === null) stopEditing(); else setBriefTarget({ ...briefTarget, name });
                    }
                    if (name === null) input.current?.focus({ preventScroll: true });
                  } : undefined} />
                ))}
              </div>
              {loaded && !key && !projects.length && <p className="pf-empty">
                {locale === "zh-CN" ? "创建项目后，可以在这里继续创作。" : "Your projects will appear here once you create one."}
              </p>}
              {loaded && key && !shownProjects.length && <div className="pf-empty" role="status">
                {locale === "zh-CN" ? "未找到匹配的项目" : "No matching projects"}
                <button type="button" onClick={clearSearch}><Icon name="close"/>{t.clearSearch}</button>
              </div>}
            </section>

            <section className="pf-section" id="games" tabIndex={-1} aria-labelledby="pf-games-title">
              <div className="pf-section-heading">
                <h2 id="pf-games-title"><Icon name="gamepad" />{t.games}</h2>
              </div>
              <div className="pf-card-grid pf-games">
                {filteredGames.map(game => (
                  <a key={game.slug} className="pf-card pf-game" href={`${gamesBase}/games/${game.slug}${online ? "/" : ""}`} target="_blank" rel="noopener noreferrer">
                    <div className="pf-card-art">
                      <img src={`/home/games/${game.slug}.webp`} alt="" width="768" height="432" loading="lazy" decoding="async" fetchPriority="low" />
                    </div>
                    <div className="pf-card-body">
                      <h3>{locale === "zh-CN" ? game.zh : game.en}</h3>
                      <span className="pf-meta">{locale === "zh-CN" ? game.detail : game.english}</span>
                      <span className="pf-card-action">{locale === "zh-CN" ? "开始游戏" : "Play"}<Icon name="arrow" /></span>
                    </div>
                  </a>
                ))}
              </div>
              {key && !filteredGames.length && <p className="pf-empty">{locale === "zh-CN" ? "未找到匹配的游戏" : "No matching games"}</p>}
            </section>
            {online && <section className="pf-section pf-home-guide">
              <h2>{locale === "zh-CN" ? "用 PixelForge 制作游戏素材" : "Creating game assets with PixelForge"}</h2>
              <p>{locale === "zh-CN"
                ? "PixelForge 是开源 AI 像素画生成器。在线生成需自备 Chat 模型的 API 密钥。下载示例素材和 Godot 工程无需密钥。"
                : "PixelForge is an open-source AI pixel art generator. Bring your own Chat API key to generate sprites. Sample assets and the Godot project are available without a key."}</p>
              <a href={gamesBase + "/guide/"} lang="zh-CN">中文入门指南</a>
              <a href={gamesBase + "/en/guide/"} lang="en">Pixel art tutorial</a>
              <Link href="/starter">{locale === "zh-CN" ? "Godot 4.3 示例工程" : "Godot 4.3 project"}</Link>
              <a href={gamesBase + (locale === "zh-CN" ? "/voxel/" : "/en/voxel/")}>
                {locale === "zh-CN" ? "3D 体素模型与八向图集" : "3D voxel models and sprite sheets"}
              </a>
            </section>}
          </main>

        </div>
    </div>
  );
}
