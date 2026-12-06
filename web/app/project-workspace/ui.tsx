"use client";

import Link from "next/link";
import { useRouter, usePathname, useSearchParams } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import type { SlotOutput } from "../../../src/contracts/asset-plan";
import { api } from "../workspace-api";
import { WorkspaceIcon as Icon } from "../workspace-icon";
import { projectLink, type ProjectSection } from "../project-workspace-links";
import { media, useProjectWorkspace } from "./shell";
import type { Counts, WorkspaceSummary } from "./types";

export const artwork = "/studio/project-workspace/";
export const errorCode = (error: unknown) => (error as { code?: string } | null)?.code ?? (error instanceof Error ? error.message : "");

export function useRemote<T>(url: string | null, version = 0, interval = 0) {
  const [value, setValue] = useState<{ url: string; data: T }>();
  const [failed, setFailed] = useState<{ url: string; error: string }>();
  useEffect(() => {
    if (!url) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    async function read() {
      try {
        const data = await api<T>(url!, { signal: controller.signal });
        if (controller.signal.aborted) return;
        setValue({ url: url!, data });
        setFailed(undefined);
      } catch (error) {
        if (!controller.signal.aborted) setFailed({ url: url!, error: errorCode(error) });
      } finally {
        if (interval && !controller.signal.aborted) timer = setTimeout(read, interval);
      }
    }
    void read();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [url, version, interval]);
  return { data: value?.url === url ? value?.data : undefined, error: failed?.url === url ? failed?.error : undefined };
}

export function useProjectQuery() {
  const query = useSearchParams();
  const pathname = usePathname();
  const router = useRouter();
  return { query, replace(values: Record<string, string | null>, hash = "") {
    const next = new URLSearchParams(query);
    for (const [key, value] of Object.entries(values)) {
      if (value) next.set(key, value);
      else next.delete(key);
    }
    router.replace(pathname + (next.size ? "?" + next : "") + hash, { scroll: false });
  } };
}

export function scopeQuery(summary: WorkspaceSummary | null) {
  return new URLSearchParams(summary?.batch ? { batchId: summary.batch.id }
    : summary?.jobs[0] ? { runId: summary.jobs[0].id } : undefined);
}

export function PageHeading({ icon, title, children, actions, status }: { icon: string; title: string; children?: ReactNode; actions?: ReactNode; status?: ReactNode }) {
  return <header className="pw-page-heading"><div><div className="pw-heading-line"><h1><Icon name={icon} />{title}</h1>{status}</div>{children && <p>{children}</p>}</div>
    {actions && <div className="pw-actions">{actions}</div>}
  </header>;
}

export function Panel({ title, icon, children, id, aside, accent, className, description }: {
  title: string; icon: string; children: ReactNode; id?: string; aside?: ReactNode; accent?: boolean; className?: string; description?: string;
}) {
  return <section className={["pw-panel", accent && "pw-accent", className].filter(Boolean).join(" ")} id={id}>
    <header className="pw-panel-heading"><h2><Icon name={icon} />{title}</h2>{description && <p>{description}</p>}{aside}</header>
    {children}
  </section>;
}

export function Empty({ message, image, children }: { message: string; image?: string; children?: ReactNode }) {
  return <div className="pw-empty">
    {image && <img src={artwork + image + ".webp"} alt="" width={200} height={104} />}
    <p>{message}</p>{children}
  </div>;
}

export function Notice({ code }: { code: string }) {
  const { t } = useProjectWorkspace();
  const copy: Record<string, string> = {
    revision_conflict: t("版本已变化，请刷新或重新预检后再确认。", "The version changed. Refresh or preview again."),
    capability_missing: t("当前模型或产物不支持此操作。检查设置或调整范围。", "The current model or asset cannot perform this action. Check settings or narrow the scope."),
    budget_exceeded: t("超出预算或队列已满。请缩小范围或稍后重试。", "Budget exceeded or queue full. Reduce scope or try again later."),
    submission_uncertain: t("上次模型调用可能已计费，确认后才可重试。", "The previous model call may have been charged. Confirm before retrying."),
    coverage_incomplete: t("有缺失或不可交付的依赖。请检查验收结果。", "A dependency is missing or unavailable. Check the review results."),
    validation_failed: t("当前范围或输入未通过校验，请检查后重试。", "The scope or input failed validation. Check it and retry."),
    provider_auth: t("模型认证失败，请检查模型与 Agent 设置。", "Model authentication failed. Check Model and Agent settings."),
  };
  return <p className="pw-notice" role="alert">{copy[code] ?? t("操作失败，请重试。", "The action failed. Try again.")} <code>{code}</code></p>;
}

export function Metrics({ totals }: { totals: Counts }) {
  const { t, locale } = useProjectWorkspace();
  const format = new Intl.NumberFormat(locale);
  const counters = [
    ["layers", totals.planned, t("计划变体", "Planned")],
    ["settings", totals.generated, t("已生成", "Generated")],
    ["check-round", totals.passed, t("已通过", "Approved")],
    ["sparkles", totals.pending, t("待验收", "Pending review")],
  ] as const;
  return <dl className="pw-metrics">{counters.map(([icon, count, label]) =>
    <div key={icon}><dt><Icon name={icon} /><span>{label}</span></dt><dd>{format.format(count)}</dd></div>)}</dl>;
}

export function State({ value }: { value: string }) {
  const { t } = useProjectWorkspace();
  const states: Record<string, string> = {
    queued: t("排队中", "Queued"), running: t("执行中", "Running"), failed: t("失败", "Failed"), blocked: t("受阻", "Blocked"),
    cancelled: t("已取消", "Cancelled"), succeeded: t("已完成", "Completed"), passed: t("已通过", "Approved"),
    pending: t("待验收", "Pending review"), ready: t("可下载", "Ready"), unavailable: t("文件不可用", "File unavailable"), needs_attention: t("待确认", "Needs attention"),
    draft: t("草案", "Draft"), approved: t("已采用", "Adopted"), candidate: t("待人工确认", "Awaiting adoption"),
    rejected: t("已保留原版", "Original retained"),
  };
  const icon = ["passed", "approved", "ready", "succeeded"].includes(value) ? "check-round" :
    ["running", "queued", "pending", "candidate"].includes(value) ? "clock" :
      ["failed", "blocked", "needs_attention"].includes(value) ? "alert" : null;
  return <span className="pw-state" data-state={value}>{icon && <Icon name={icon} />}{states[value] ?? value}</span>;
}

export function Thumb({ fileId, icon = "layers" }: { fileId?: string | null; icon?: string }) {
  const { projectId } = useProjectWorkspace();
  return <span className="pw-thumb">{fileId ? <img src={media(projectId, fileId)} width={56} height={56} loading="lazy" alt="" />
    : <Icon name={icon} />}</span>;
}

export function FrameStrip({ artifact, count = 5 }: { artifact: SlotOutput; count?: number }) {
  const { projectId, t } = useProjectWorkspace();
  const frames = artifact.preview?.kind === "animation" ? artifact.preview.frames : [];
  if (!frames.length) return <Thumb fileId={artifact.fileId} />;
  const src = media(projectId, artifact.fileId);
  return <span className="pw-frame-strip" aria-label={t("动画帧缩略图", "Animation frame thumbnails")} role="img">
    {frames.slice(0, count).map(({ rect: [x, y, width, height] }, index) => <span className="pw-thumb" key={index}>
      <span className="pw-thumb-frame" aria-hidden="true" style={{
        aspectRatio: `${width} / ${height}`, width: `${100 * Math.min(1, width / height)}%`,
        backgroundImage: `url("${src}")`, backgroundSize: `${100 * artifact.width / width}% ${100 * artifact.height / height}%`,
        backgroundPosition: `${width === artifact.width ? 0 : x * 100 / (artifact.width - width)}% ${height === artifact.height ? 0 : y * 100 / (artifact.height - height)}%`,
      }} /></span>)}</span>;
}

export const profileIcon = (profile: string) => ({
  prop: "package", character: "person", environment: "tree", tile: "layers",
  effect: "sparkles", ui: "grid", map: "map",
} as Record<string, string>)[profile] ?? "layers";

export function CoverageTable({ summary, inventory = false }: { summary: WorkspaceSummary; inventory?: boolean }) {
  const { t, projectId } = useProjectWorkspace();
  const query = scopeQuery(summary);
  const labels = [t("计划变体", "Planned"), t("已生成", "Generated"), t("已通过", "Approved"), t("待验收", "Pending")];
  const groups = new Map<string, typeof summary.variants>();
  for (const variant of summary.variants) {
    const profile = variant.slot.spec.profile;
    const items = groups.get(profile);
    if (items) items.push(variant);
    else groups.set(profile, [variant]);
  }
  return <div className="pw-table-wrap"><table className="pw-coverage">
    <thead><tr><th scope="col">{t("资产领域", "Asset domain")}</th>{labels.slice(0, inventory ? 4 : 3).map(label =>
      <th scope="col" key={label}>{label}</th>)}<th scope="col">{t("当前状态", "Status")}</th><th scope="col">{t("操作", "Action")}</th></tr></thead>
    <tbody>{summary.groups.map(group => {
      const items = groups.get(group.id) ?? [];
      const names = [...new Set(items.map(item => item.slot.spec.name))];
      const link = new URLSearchParams([...query, ["profile", group.id]]);
      const state = group.passed === group.planned ? "passed" : group.failed ? "blocked"
        : items.some(item => item.status === "running" || item.status === "queued") ? "running" : group.pending ? "pending" : "draft";
      return <tr key={group.id}>
        <th scope="row"><div className="pw-coverage-domain">
          <div className="pw-thumbs">{group.fileIds.length ? group.fileIds.slice(0, inventory ? 1 : 3).map(id => <Thumb key={id} fileId={id} />)
            : <Thumb icon={profileIcon(group.id)} />}</div>
          <div><strong>{profileLabel(group.id, t)}</strong>{names.length > 0 && <small>{names.slice(0, 2).join(" · ")}</small>}</div>
        </div></th>
        {[group.planned, group.generated, group.passed, ...(inventory ? [group.pending] : [])].map((count, index) =>
          <td className={index === 3 ? "pw-pending-count" : undefined} data-label={labels[index]} key={labels[index]}>{count}</td>)}
        <td className="pw-coverage-state"><State value={state} /></td>
        <td className="pw-coverage-action"><Link className="pw-inline-link" href={projectLink(projectId, group.generated ? "review" : "scope", link)}>
          {t("查看详情", "View details")}<Icon name="chevron-right" /></Link></td>
      </tr>;
    })}</tbody>
  </table></div>;
}

export function NextAction({ section, children, query, primary = true }: { section: ProjectSection; children: ReactNode; query?: URLSearchParams; primary?: boolean }) {
  const { projectId } = useProjectWorkspace();
  return <Link className={primary ? "primary" : "outline"} href={projectLink(projectId, section, query)}>{children}<Icon name="arrow" /></Link>;
}

export function Timeline({ events, variants = [], previews = false }: {
  events: WorkspaceSummary["events"]; variants?: WorkspaceSummary["variants"]; previews?: boolean;
}) {
  const { t, date } = useProjectWorkspace();
  const messages: Record<string, [string, string]> = {
    "plan.confirmed": ["确认生产范围", "Production scope confirmed"],
    "slot.started": ["开始生成", "Generation started"], "slot.recipe_saved": ["已保存生成方案", "Generation recipe saved"],
    "slot.reused": ["复用登记产物", "Registered output reused"], "slot.published": ["已登记产物", "Output published"],
    "slot.needs_attention": ["模型调用待确认", "Model call needs attention"],
    "slot.failed": ["生成失败", "Generation failed"], "slot.qa_failed": ["未通过质检", "Quality check failed"],
    "run.completed": ["本次运行完成", "Run completed"],
  };
  const slots = new Map(variants.map(item => [item.slot.id, item]));
  return <ol className="pw-timeline">{events.map(event => {
    const message = messages[event.kind];
    const item = event.slotId ? slots.get(event.slotId) : undefined;
    const tone = ["run.completed", "slot.published", "slot.reused"].includes(event.kind) ? "complete"
      : ["slot.failed", "slot.qa_failed", "slot.needs_attention"].includes(event.kind) ? "attention" : "active";
    return <li key={event.seq} data-tone={tone}><time dateTime={event.createdAt}>{date(event.createdAt)}</time>
      <Icon name={tone === "complete" ? "check-round" : tone === "attention" ? "alert" : "clock"} />
      <div className="pw-timeline-copy"><strong>{message ? t(...message) : event.kind}</strong>
        {event.slotId && <small>{item ? [item.slot.spec.name, item.slot.spec.variant.label].filter((value, index, names) => names.indexOf(value) === index).join(" · ") : event.slotId}</small>}</div>
      {previews && item?.artifact && event.kind === "slot.published" && <Thumb fileId={item.artifact.fileId} />}
    </li>;
  })}</ol>;
}

export function profileLabel(profile: string, t: (zh: string, en: string) => string) {
  const names: Record<string, [string, string]> = {
    prop: ["道具", "Props"], character: ["角色", "Characters"], environment: ["环境", "Environment"],
    tile: ["瓦片", "Tiles"], effect: ["特效", "Effects"], ui: ["界面", "UI"], map: ["地图", "Maps"], other: ["其他", "Other"],
  };
  return names[profile] ? t(...names[profile]) : profile;
}
