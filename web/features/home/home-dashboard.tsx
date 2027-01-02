"use client";
import { formatMessage, planLocale, type Locale, uiText } from "../../shared/i18n/locale";
import {characterBudget,type CharacterPreset} from "../../../src/contracts/character-presets";
import {ToolShelf,detectMode,modes,type Mode} from "./asset-tools";
import { online } from "../../shared/demo";

import { IntentLink as Link } from "../../shared/ui/intent-link";
import {StarterEntry} from "../starter/entry";
import type {DraftView} from "../../../src/contracts/recipe-pack";
import type { RuntimeSettingsView } from "../../../src/contracts/runtime-settings";
import type { PixelEnginePreference, PlanIR, VoxelRequest } from "../../../src/contracts/asset-plan";
import { requestsVoxelOutput } from "../../../src/domain/voxel-intent";
import { animationRequirement } from "../../../src/agent/animation-requirements";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { homeCopy, type Theme } from "./home-copy";
import { FreeDrawEntry } from "./free-draw-entry";
import { useSampleEditor } from "../sample-editor/entry";
import { CreationGuide, example, Inspiration, type Genre } from "./inspiration";
import { projectDraftKey, projectIdPattern, type Project, type ProjectSummary } from "../projects/project-session";
import { updateProjectList } from "../projects/project-management";
import { ProjectCard } from "../projects/project-card";
import { useAsepriteAvailability } from "../projects/pixel-engine-select";
import { launchSummary } from "./launch-summary";
import { clearHomeDraft, readHomeDraft, saveHomeDraft, type HomeDraft } from "./home-draft";
import { forgetLaunch, recoverLaunch, rememberLaunch } from "./launch-recovery";
import { HomePixelEnginePicker } from "./home-pixel-engine-picker";
import { useVoxelStatus, voxelCopy, voxelFromSpec, VoxelOptions, VoxelSizes } from "../projects/voxel-options";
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

// Only hint on simple name | description rows. The API remains authoritative
// for counts, numbered lists, dependencies and the complete release grammar.
function plainInventory(prompt: string) {
  if (prompt.length > 8000 || !prompt.includes("\n")) return false;
  const lines = prompt.trim().split(/\r?\n/);
  return lines.length >= 2 && lines.every(line => {
    const [name, description, extra] = line.split(/[|｜]/);
    return extra === undefined && name.trim().length > 0 && name.trim().length <= 80 &&
      !/^\s*(?:[0-9０-９]+[.．、)）]|[-*+]\s)/.test(name) &&
      !!description?.trim() && description.trim().length <= 600;
  });
}

// Only explicit format requests block submission. Ambiguous art styles stay editable.
function suggestFormat(prompt: string, voxel: boolean, available: boolean, serverRequiresModel: boolean, locale: Locale) {
  const model = serverRequiresModel || requestsVoxelOutput(prompt);
  if (!voxel && !model) return;
  if (animationRequirement(prompt)) {
    if (model) return { action: "edit", message: uiText(locale, "3D 暂不支持动画。请删去动作要求，或改为描述 2D 动画。", "3D models are static. Remove the motion request or describe a 2D animation.") };
    return { action: "sprite", message: uiText(locale, "3D 目前只能做静态模型。要做动画，请切换到 2D，或删去动画要求。", "3D is static. Switch to 2D for animation, or remove the motion request.") };
  }
  if (voxel) return;
  if (!available) return { action: "edit", message: uiText(locale, "当前入口无法制作三维模型。可以改写为「2D 体素风精灵图」，或在支持 3D 的本地工作区创建。", "3D is unavailable here. Try a 2D voxel-style sprite or use a local workspace with 3D enabled.") };
  return { action: "voxel", message: uiText(locale, "你描述的是三维模型。切换后会保留原文，确认创建才会生成。", "Your brief asks for a 3D model. Switching keeps your text and won’t start generation.") };
}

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
  const [localAgent,setLocalAgent]=useState("");
  const [briefLoading, setBriefLoading] = useState(true);
  const [canvas,setCanvas]=useState(false);
  useEffect(()=>{try{setCanvas(localStorage.getItem("pf:use-canvas")==="1")}catch{}},[]);
  const [submitting, setSubmitting] = useState(false);
  const [imageConfigured, setImageConfigured] = useState(false);
  const [production, setProduction] = useState<Production>();
  const [voxelChoice, setVoxelChoice] = useState<VoxelRequest>();
  const voxelStatus = useVoxelStatus(localTools && !draft);
  const offerVoxel = voxelStatus === true;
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
  const [storageFailed, setStorageFailed] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const allowTools=localTools&&!draft&&!requestedProject&&!voxel;
  const mode=allowTools&&regular!==prompt?detectMode(prompt):undefined;
  const briefBusy = submitting || briefLoading;
  const blocked = briefBusy || Boolean(requestedProject && !briefTarget);
  const showPixelEngine = localTools && !briefTarget && !voxel && production !== "image";
  const canReview = (allowTools || !!voxel) && !mode;
  const pixelEngine = engineOverride ?? (asepriteAvailable === undefined ? undefined : asepriteAvailable ? "aseprite" : "auto");
  const offerJoint=allowTools&&!mode&&showPixelEngine&&!planFirst;
  const useJoint=offerJoint&&!!joint&&reviewReady;
  const unavailableOptions = !online && !mode && !unavailableVoxel && (
    (production === "image" && !imageConfigured) || (offerJoint && !!joint && !reviewReady) ||
    (showPixelEngine && !useJoint && engineOverride === "aseprite" && asepriteAvailable !== true)
  );
  const manual = canReview && planFirst;
  const hasBrief = !!prompt.trim();
  const setupRequired = draft ? !modelReady && !(production === "image" && imageConfigured)
    : hasBrief && !mode && !briefTarget && modelReady === false && production !== "image";
  const suggestion = online || mode || unavailableVoxel ? undefined
    : suggestFormat(prompt, !!voxel, offerVoxel, briefError === "voxel_opt_in", locale);
  const switchToAutomatic = !suggestion && manual && allowTools && !setupRequired && !unavailableOptions &&
    (briefError === "inventory_plan_first" || plainInventory(prompt));
  const guidance = switchToAutomatic ? uiText(locale,
    "素材清单不支持「先确认方案」。请切换到自动生成，再确认提交。切换本身不会启动任务。",
    "Asset lists cannot use Review plan first. Switch to automatic, then submit when ready. Switching alone starts no jobs.")
    : suggestion?.message;
  const switchTo3D = suggestion?.action === "voxel";
  const switchTo2D = suggestion?.action === "sprite";
  const sampleMode = voxel || switchTo3D ? "voxel" : useJoint ? "animation" : "sprite";
  const sample = useSampleEditor(locale, blocked, sampleMode);
  const summary = (hasBrief || manual) && !guidance && !unavailableVoxel && !unavailableOptions && !online && !mode && !setupRequired
    ? launchSummary({
        locale, manual, voxel, joint: useJoint && joint ? joint : undefined,
        mode: production ?? (previousPlanId ? "inherit" : "agent"),
      })
    : undefined;
  const submitLabel = switchTo3D ? (uiText(locale, "切换到 3D", "Switch to 3D"))
    : switchTo2D ? (uiText(locale, "切换到 2D", "Switch to 2D"))
    : switchToAutomatic ? uiText(locale, "切换到自动生成", "Switch to automatic")
    : guidance ? (uiText(locale, "修改描述", "Edit brief"))
    : setupRequired ? (draft ? t.setup : uiText(locale, "配置模型", "Set up model"))
    : useJoint ? (uiText(locale, "生成角色动画", "Generate character animations"))
    : mode ? formatMessage(uiText(locale, "打开{0}", "Open {0}"), uiText(locale, modes[mode][0], modes[mode][1]))
    : online ? (uiText(locale, "进入 PixelBolt 生成", "Open PixelBolt"))
    : briefTarget ? t.updatePlan : t.start;

  useEffect(() => {
    const navigation = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined;
    if (navigation?.type === "reload" || !window.matchMedia("(prefers-reduced-motion: no-preference)").matches) return;
    try {
      if (sessionStorage.getItem(heroIntroKey)) return;
      sessionStorage.setItem(heroIntroKey, "1");
    } catch {}
    setHeroIntro(true);
  }, []);

  function restoreNewDraft() {
    const saved = readHomeDraft();
    setCustomPrompt(saved?.prompt ?? null);
    setVoxelChoice(saved?.voxelChoice);
    setEngineOverride(saved?.engineOverride);
    setProduction(saved?.production);
    setJoint(saved?.joint ?? "");
    setPlanFirst(saved?.planFirst ?? false);
    setRegular(saved?.regular ? saved.prompt : undefined);
    return saved;
  }

  useEffect(() => {
    if (online || briefLoading || submitting || requestedProject || draft || briefError === "request") return;
    const text = displaced ?? prompt;
    setStorageFailed(!saveHomeDraft({ prompt: text, voxelChoice, engineOverride, production, planFirst, joint, regular: regular === text }));
  }, [briefLoading, submitting, requestedProject, draft, briefError, displaced, prompt, voxelChoice, engineOverride, production, planFirst, joint, regular]);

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
      const saved = restoreNewDraft();
      if (!saved || !localTools) setBriefLoading(false);
      else void recoverLaunch(saved, controller.signal).then(result => {
        if (controller.signal.aborted) return;
        if (!result) { setBriefLoading(false); return; }
        const { ticket, receipt } = result;
        let useCanvas = false;
        try { useCanvas = localStorage.getItem("pf:use-canvas") === "1"; } catch {}
        forgetLaunch(ticket);
        clearHomeDraft();
        router.replace(creationLink(receipt.projectId, receipt, useCanvas));
      }).catch(() => {
        if (!controller.signal.aborted) { setBriefError("unconfirmed"); setBriefLoading(false); }
      });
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
        setLocalAgent(settings.agent?.mode==="local"?settings.agent.command?.name??"":"");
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
    else if (online && !displaced) saveNewBrief(example(locale, next).prompt);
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
    setDisplaced(null);
    restoreNewDraft();
    window.history.replaceState(null, "", "/#create");
    input.current?.focus({ preventScroll: true });
  }

  async function cancelCopy(){
    if(!draft||blocked)return;
    setBriefLoading(true);
    try{
      await api("/api/v1/projects/"+draft.projectId+"/recipes/draft/"+draft.draftId,{method:"DELETE"});
      try{sessionStorage.removeItem(draft.draftId)}catch{}
      setDraft(undefined);restoreNewDraft();setGenre(null);setDisplaced(null);
      window.history.replaceState(window.history.state,"","/#create");
    }catch{setBriefError("request")}finally{setBriefLoading(false)}
  }
  function chooseFormat(value?: VoxelRequest) {
    setVoxelChoice(value);
    setBriefError("");
    if (value) {
      setJoint("");
      setProduction(undefined);
      if (genre !== null && customPrompt === null) {
        setCustomPrompt(displaced ?? "");
        setDisplaced(null);
      }
      setGenre(null);
    }
  }

  async function create(draftPrompt: string, theme?: Theme) {
    if (guidance) return;
    if (unavailableVoxel || unavailableOptions || blocked || createRequest.current) return;
    if (online) {
      try { sessionStorage.setItem("pixelforge:online-brief", draftPrompt); }
      catch { setBriefError("request"); return; }
      router.push("/studio");
      return;
    }
    if (setupRequired) {
      router.push(draft ? "/settings?from="+draft.projectId+"&draft="+draft.draftId : "/settings");
      return;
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
    const brief = { ...(useJoint&&joint?{characterPreset:joint}:{}), prompt: draftPrompt, locale: planLocale(locale), previousPlanId,
      ...(voxel ? { voxel, productionMode: "agent" as const } : { productionMode: production }) };

    let ticket: Awaited<ReturnType<typeof rememberLaunch>> | undefined;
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
        const key = rememberSubmission(lastSubmission, payload);
        if (localTools && !draft) {
          const input: HomeDraft = { prompt: draftPrompt, voxelChoice, engineOverride, production, planFirst, joint, regular: regular === draftPrompt };
          ticket = await rememberLaunch(input, key);
          if (controller.signal.aborted) return;
          saveHomeDraft(input);
        }
        ({ project, autoProduction, creationId } = await post<{ project: Project; autoProduction?: boolean; creationId?: string }>(
          "/api/v1/projects/launch", payload, ticket?.key ?? key, controller.signal));
      }
      if (controller.signal.aborted) return;
      if (!autoProduction && !creationId) startProjectPlanning(project.id, brief);
      if(draft){try{sessionStorage.removeItem(draft.draftId)}catch{}}
      else if (!briefTarget) clearHomeDraft();
      if (ticket) forgetLaunch(ticket);
      router.push(creationLink(project.id, { creationId, autoProduction }, localTools && canvas && !manual));
    } catch (error) {
      if (controller.signal.aborted) return;
      const { expected, listed, reason } = error instanceof ApiError ? error.details ?? {} : {};
      const rejected = error instanceof ApiError && error.status && error.status >= 400 && error.status < 500
        && error.status !== 408 && error.message !== "submission_uncertain" && error.message !== "idempotency_conflict";
      const inventoryConflict = manual && error instanceof ApiError && error.status === 400 &&
        error.message === "validation_failed" && reason === "inventory_plan_first";
      if (ticket && rejected) forgetLaunch(ticket);
      setBriefError(ticket && !rejected ? (ticket.stored ? "unconfirmed" : "no_storage") :
        inventoryConflict || reason === "voxel_opt_in" ? reason : error instanceof Error ? error.message : "request");
      if (typeof expected === "number" && typeof listed === "number" && Number.isSafeInteger(expected)
        && Number.isSafeInteger(listed) && expected > 0 && listed >= 0 && expected !== listed) {
        setCounts({ expected, listed });
      }
      setSubmitting(false);
      createRequest.current = null;
    }
  }

  function submissionMessage() {
    if (briefError === "unconfirmed") return uiText(locale, "提交未确认，请先检查任务记录。相同需求重试沿用原提交编号。", "Submission unconfirmed. Check job history before retrying the same request.");
    if (briefError === "no_storage") return uiText(locale, "提交未确认，请先检查任务记录。浏览器无法保存草稿，刷新前请复制需求。", "Submission unconfirmed. Check job history and copy the prompt before reloading. Storage unavailable.");
    if (briefError === "character_length") return uiText(locale, "请将角色描述缩短至 300 字以内", "Keep the description under 300 characters.");
    if (briefError === "revision_conflict") return uiText(locale, "此项目已有发布清单。请在项目中查看进度，或新建项目提交另一份清单。", "This project already has a release inventory. View its progress or create a project for a different list.");
    if (briefError === "validation_failed" || briefError === "coverage_incomplete") {
      if (voxel) return voxelCopy[locale].error;
      if (counts) return formatMessage(uiText(locale,
        "要求 {0} 项，识别到 {1} 项。请核对数量、编号和每行的名称与规格。",
        "Requested {0} items, found {1}. Check the numbering and each item’s name and brief."), counts.expected, counts.listed);
      return uiText(locale, "这次描述没能提交。请先写明要画的主体，再补充外观或动作。", "We couldn’t use this brief. Start with the subject, then add its appearance or action.");
    }
    return propCopy[locale].requestError;
  }

  const key = query.trim().toLocaleLowerCase(locale);
  const matches = (value: string) => value.toLocaleLowerCase(locale).includes(key);
  const filteredGames = games.filter(game => matches(Object.values(game).join(" ")) || matches(uiText(locale, game.detail, game.english)));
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
                <h1 id="pf-title">{online
                  ? locale==="zh-CN"?<>一句话生成<em>像素素材</em></>:t.onlineTitle
                  : <>{t.title}<em>{t.titleAccent}</em></>}</h1>
                {draft||requestedProject ? <p className="pf-lead">{t.lead}</p> : <>
                  <p className="pf-lead pf-acp-lead">{online||!localTools
                    ? uiText(locale,"桌面版通过 ACP 调用本机 Agent，在线版使用 Chat API。","Use the Chat API online, or connect a local Agent via ACP on desktop.")
                    : localAgent
                      ? uiText(locale,"已选择本机 Agent。在下方描述素材，点击「创建项目」。","Local Agent selected. Describe your assets below and choose Create project.")
                      : uiText(locale,"通过 ACP 接入本机 Agent，再输入想画的角色、道具或场景。","Connect a local Agent via ACP, then describe a character, item or scene.")}</p>
                  <div className="pf-acp-line">
                    {localAgent
                      ? <span className="pf-acp-current" title={localAgent}><Icon name="check-round"/><strong>{localAgent}</strong></span>
                      : <span className="pf-acp-names" lang="en">Codex<i/>Claude Code<i/>OpenCode</span>}
                    {localTools&&!online
                      ? <Link className="pf-acp-action" href="/settings?connect=acp" aria-disabled={blocked||undefined}
                          onClick={event=>{if(blocked)event.preventDefault()}}>
                          <Icon name="link"/>{localAgent?uiText(locale,"管理 Agent","Manage Agent"):uiText(locale,"接入本机 Agent","Connect Agent")}<Icon name="arrow"/>
                        </Link>
                      : <a className="pf-acp-action" href={locale==="zh-CN"
                          ?"https://github.com/linyshdhhcb/PixelForge/blob/main/README.zh-CN.md#通过-acp-接入本机-agent"
                          :"https://github.com/linyshdhhcb/PixelForge#connect-a-local-agent-via-acp"}
                          target="_blank" rel="noopener noreferrer"><Icon name="link"/>{uiText(locale,"桌面版 ACP 教程","Desktop ACP guide")}<Icon name="arrow"/></a>}
                  </div>
                </>}
                {draft&&<div className="pf-starter-row">
                  <strong>{uiText(locale, "配方草稿 · 将创建新项目", "Recipe draft · Creates a new project")}</strong>
                  {!modelReady&&<Link className="pf-recipe-btn" href={"/settings?from="+draft.projectId+"&draft="+draft.draftId}>{uiText(locale, "配置模型或本地 Agent", "Set up a model or local Agent")}</Link>}
                  <button type="button" disabled={blocked} className="pf-recipe-btn" onClick={cancelCopy}>{uiText(locale, "取消草稿", "Discard draft")}</button>
                </div>}
                <form className="pf-brief" aria-busy={briefBusy} onSubmit={event => { event.preventDefault(); if(mode){openTool(mode);return} void create(prompt, typeof genre === "string" ? genre : undefined); }}>
                  {templatePulse > 0 && <span key={templatePulse} className="pf-brief-template-pulse" aria-hidden="true" />}
                  <div className="pf-brief-heading" data-local={localTools && !draft || undefined}>
                    {offerVoxel && <VoxelOptions locale={locale} value={voxel} disabled={blocked} onChange={chooseFormat} showSizes={false} />}
                    <div className="pf-brief-hint" id="pf-editor-hint" data-pending={voxelStatus === undefined || undefined}>
                      <span className="pf-brief-keys">{!guidance && <><kbd>Enter</kbd> {setupRequired ? (uiText(locale, "去设置", "for setup")) : t.submitKey} </>}<kbd>Shift + Enter</kbd> {t.newlineKey}</span>
                      <span hidden={offerVoxel && !prompt && !useJoint} data-limit={useJoint && prompt.trim().length > 300 || undefined}>
                        {useJoint ? prompt.trim().length + " / 300" : prompt.length} {t.chars}
                      </span>
                    </div>
                  </div>
                  {voxel && <p className="pf-output-hint">{voxelCopy[locale].hint}</p>}
                  <textarea ref={input} aria-label={t.brief} name="brief" aria-describedby={guidance ? "pf-editor-hint pf-mode-help" : "pf-editor-hint"} placeholder={voxel ? voxelCopy[locale].placeholder : t.placeholder} value={prompt} rows={3} disabled={blocked} enterKeyHint="send"
                    onKeyDown={event => {
                      if (event.key !== "Enter" || event.shiftKey || event.altKey || event.ctrlKey || event.metaKey) return;
                      // Some browsers report the final IME keydown with keyCode 229 after composition ends.
                      if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
                      event.preventDefault();
                      if (guidance) { event.currentTarget.form?.querySelector<HTMLButtonElement>(".pf-brief-submit")?.focus(); return; }
                      if (!event.repeat && !blocked && prompt.trim()) event.currentTarget.form?.requestSubmit();
                    }}
                    onChange={event => {
                      const value = event.target.value;
                      setCustomPrompt(value === preset ? null : value);
                      setDisplaced(null);
                      setBriefError("");
                      if(draft){try{sessionStorage.setItem(draft.draftId,value)}catch{}}
                      else if (online) saveNewBrief(value);
                    }} />
                  <div className="pf-brief-actions">
                    {mode&&<>
                      <button type="button" className="pf-restore-brief" onClick={()=>setRegular(prompt)}>{uiText(locale, "改用常规生成", "Use standard generation")}</button></>}
                    {localTools && !mode && <button type="button" className="pf-restore-brief" disabled={blocked}
                      aria-expanded={expanded} aria-controls="pf-more-settings" onClick={() => setExpanded(!expanded)}>
                      <Icon name="settings" />{uiText(locale, "生成设置", "Options")}<Icon name="chevron-down" />
                    </button>}
                    {displaced && <button type="button" className="pf-restore-brief" disabled={blocked} onClick={() => {
                      setCustomPrompt(displaced);
                      setGenre(null);
                      setDisplaced(null);
                      setBriefError("");
                      focusBrief();
                    }}>{uiText(locale, "恢复原输入", "Restore draft")}</button>}
                    <div className="pf-brief-buttons">
                      {(briefTarget || requestedProject) && <span title={t.stopEditing}>
                        <button className="pf-brief-cancel" type="button" aria-label={t.stopEditing} disabled={briefBusy} onClick={stopEditing}>
                          <Icon name="close" />
                        </button>
                      </span>}
                      <span title={submitting ? t.submitting : submitLabel}>
                        <button className="pf-brief-submit" type={guidance ? "button" : "submit"}
                          onClick={guidance ? event => {
                            event.preventDefault();
                            if (switchTo3D) chooseFormat({ grid: 32, cellPx: 64 });
                            else if (switchTo2D) chooseFormat();
                            else if (switchToAutomatic) {
                              setPlanFirst(false);
                              setBriefError("");
                            }
                            focusBrief();
                          } : undefined}
                          aria-label={summary ? submitLabel+" · "+summary.label : submitLabel}
                          aria-describedby={guidance ? "pf-mode-help" : summary ? "pf-launch-summary" : undefined}
                          data-submitting={submitting || undefined} disabled={unavailableVoxel || unavailableOptions || blocked || !prompt.trim()}>
                          {submitting ? t.submitting : submitLabel}
                          {submitting ? <Icon name="loader" className="pf-brief-submit-loader" />
                            : <Icon name="arrow" className="pf-brief-send-arrow" />}
                        </button>
                      </span>
                    </div>
                  </div>
                  {unavailableVoxel && <p className="pf-brief-status" role="alert">
                    {uiText(locale, "尚未确认本地 3D 功能可用。请检查服务后刷新，原需求已保留。", "Local 3D support is unconfirmed. Check the service and reload. Your brief is preserved.")}
                    <button type="button" className="pf-restore-brief" disabled={blocked} onClick={() => {
                      chooseFormat(); focusBrief();
                    }}>{voxelCopy[locale].flat}</button>
                  </p>}
                  {unavailableOptions && <div className="pf-brief-status pf-brief-actions" role="alert">
                    {uiText(locale, "已选设置暂不可用。请检查本地配置或重置选项。", "Selected options unavailable. Check local settings or reset options.")}
                    <button type="button" className="pf-restore-brief" disabled={blocked} onClick={() => {
                      setJoint(""); setProduction(undefined); setEngineOverride(undefined); focusBrief();
                    }}>{uiText(locale, "重置", "Reset")}</button>
                  </div>}
                  {storageFailed && <p className="pf-brief-status" role="status">{uiText(locale, "无法保存草稿，离开前请复制需求。", "Draft not saved. Copy your brief before leaving.")}</p>}
                  {guidance && <p className="pf-mode-help" id="pf-mode-help" role="status">{guidance}</p>}
                  {localTools && !mode && <div className="pf-more-settings" id="pf-more-settings" hidden={!expanded}>
                    <div className="pf-brief-actions">
                      {voxel && <VoxelSizes locale={locale} value={voxel} onChange={setVoxelChoice} disabled={blocked} />}
                      {!manual && <button className="pf-restore-brief" type="button" aria-pressed={canvas} disabled={blocked}
                        onClick={()=>{setCanvas(!canvas);try{localStorage.setItem("pf:use-canvas",canvas?"0":"1")}catch{}}}>
                        <Icon name={canvas ? "check-round" : "infinity"}/>{uiText(locale, "画布模式", "Canvas")}</button>}
                      {showPixelEngine && <HomePixelEnginePicker value={useJoint?"pixelbolt":pixelEngine} available={asepriteAvailable}
                        onChange={setEngineOverride} disabled={blocked||useJoint} locale={locale} />}
                      {!voxel && imageConfigured && <label className="pf-brief-production">
                        <span>{uiText(locale, "生成方式", "Production mode")}</span>
                        <select value={production ?? ""} disabled={blocked} onChange={event => {
                          if (event.target.value === "image") setJoint("");
                          setProduction((event.target.value || undefined) as Production | undefined);
                        }}>
                          {previousPlanId && <option value="">{uiText(locale, "沿用现有方案", "Keep current mode")}</option>}
                          <option value={previousPlanId ? "agent" : ""}>{uiText(locale, "Agent 绘制", "Agent drawing")}</option>
                          <option value="image">{uiText(locale, "图像模型（静态位图）", "Image model (still bitmap)")}</option>
                        </select>
                      </label>}
                    </div>
                    <div className="pf-launch-options">
                      {canReview && <label className="pf-launch-mode">
                        <input type="checkbox" checked={planFirst} disabled={blocked||useJoint} onChange={event => {
                          if (briefError === "inventory_plan_first") setBriefError("");
                          setPlanFirst(event.target.checked);
                        }}/>
                        {uiText(locale, "先确认方案", "Review plan first")}
                      </label>}
                      {offerJoint && reviewReady && <label className="pf-launch-mode">
                        {uiText(locale, "角色动画", "Character animation")}
                        <select value={joint} disabled={blocked} onChange={e=>setJoint(e.target.value as CharacterPreset|"")}>
                          <option value="">{uiText(locale, "按描述规划", "From brief")}</option>
                          <option value="idle-four">{uiText(locale, "四向待机", "Four idle views")}</option>
                          <option value="idle-eight">{uiText(locale, "八向待机", "Eight idle views")}</option>
                          <option value="combat-four">{uiText(locale, "四向待机、步行、攻击", "Four views · idle, walk, attack")}</option>
                        </select>
                      </label>}
                      {useJoint && joint && <small>
                        {formatMessage(uiText(locale, "单角色 · 64×64 · 含一次返修与复核，最多 {0} 次调用",
                          "One 64×64 actor · {0} calls maximum including one repair and review"), characterBudget(joint).maxModelRuns)}
                      </small>}
                      {offerJoint && !reviewReady && <details className="pf-animation-help">
                        <summary>{uiText(locale, "角色动画", "Character animation")}<Icon name="chevron-down" /></summary>
                        <p>{uiText(locale, "使用四向或八向动作预设，需要本地 Codex 视觉复核。", "Four- and eight-view presets require local Codex visual review.")}</p>
                        <Link href="/settings" className="pf-model-help">{uiText(locale, "配置视觉复核", "Set up visual review")}<Icon name="chevron-right" /></Link>
                      </details>}
                    </div>
                  </div>}
                  {summary && <details className="pf-launch-summary" id="pf-launch-summary">
                    <summary><strong>{summary.label}</strong> · {summary.cost}
                      <span>{uiText(locale, "查看详情", "Details")} <Icon name="chevron-down" /></span>
                    </summary>
                    <div>{summary.output}</div>
                    <div>{summary.uncertainty}</div>
                  </details>}
                  {setupRequired && !draft && !guidance && <p className="pf-mode-help" role="status">
                    {uiText(locale, "可在上方接入本机 Agent，或点击「配置模型」填写 API。回来后会保留这段描述。", "Connect an Agent above or set up a model API. Your brief will be here when you return.")}
                  </p>}
                </form>
                {!draft && !requestedProject && <FreeDrawEntry locale={locale} disabled={blocked}
                  sample={!online&&localTools?sample.button:undefined}/>}
                <span className="pf-brief-announcement" role="status">{submitting ? t.submitting : ""}</span>
                {requestedProject && briefLoading && <p className="pf-brief-status" role="status">{t.briefLoading}</p>}
                {briefError && !guidance && <p className="pf-brief-status" data-error role="alert">
                  {submissionMessage()}
                </p>}
              </div>
            </section>
            {!online && <div className="pf-quick-actions">
              {allowTools && <ToolShelf prompt={prompt} projects={projects} mode={tool} choose={openTool} suggested={mode} disabled={blocked} locale={locale}/>}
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
                <button type="button" onClick={() => setRefresh(value => value + 1)}><Icon name="refresh" />{uiText(locale, "重试", "Retry")}</button>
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
                {uiText(locale, "创建项目后，可以在这里继续创作。", "Your projects will appear here once you create one.")}
              </p>}
              {loaded && key && !shownProjects.length && <div className="pf-empty" role="status">
                {uiText(locale, "未找到匹配的项目", "No matching projects")}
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
                      <span className="pf-meta">{uiText(locale, game.detail, game.english)}</span>
                      <span className="pf-card-action">{uiText(locale, "开始游戏", "Play")}<Icon name="arrow" /></span>
                    </div>
                  </a>
                ))}
              </div>
              {key && !filteredGames.length && <p className="pf-empty">{uiText(locale, "未找到匹配的游戏", "No matching games")}</p>}
            </section>
            {online && <section className="pf-section pf-home-guide">
              <h2>{uiText(locale, "用 PixelForge 制作游戏素材", "Creating game assets with PixelForge")}</h2>
              <p>{uiText(locale, "点击「自由创作」即可手绘像素画、制作分层动画。绘制、导出和下载示例素材或 Godot 工程都无需密钥。使用 AI 生成素材时，请接入自己的 Chat 模型。", "Choose Free draw to paint sprites and animate layers. Drawing, exporting and downloading samples or the Godot project need no key. Bring your own Chat API key for AI generation.")}</p>
              <a href={gamesBase + "/guide/"} lang="zh-CN">中文入门指南</a>
              <a href={gamesBase + "/en/guide/"} lang="en">Pixel art tutorial</a>
              <Link href="/starter">{uiText(locale, "Godot 4.3 示例工程", "Godot 4.3 project")}</Link>
              <a href={gamesBase + (locale === "zh-CN" ? "/voxel/" : "/en/voxel/")}>
                {uiText(locale, "3D 体素模型与八向图集", "3D voxel models and sprite sheets")}
              </a>
            </section>}
          </main>

        </div>
    </div>
  );
}
