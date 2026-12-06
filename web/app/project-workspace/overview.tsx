"use client";

import Link from "next/link";
import { WorkspaceIcon as Icon } from "../workspace-icon";
import { media, useProjectWorkspace } from "./shell";
import { artwork, CoverageTable, Empty, FrameStrip, Metrics, NextAction, Panel, profileIcon, profileLabel, scopeQuery, State, Thumb, Timeline } from "./ui";

export function Overview() {
  const { projectId, summary, offline, localTools, t, locale } = useProjectWorkspace();
  if (!summary) return offline ? null : <p role="status">{t("正在读取项目…", "Loading project…")}</p>;
  const query = scopeQuery(summary);
  const nextLabel = {
    scope: t("确认产出范围", "Confirm scope"), production: t("查看生产", "View production"),
    review: t("继续验收", "Continue review"), delivery: t("查看交付", "View delivery"),
  }[summary.next];
  const description = summary.plan?.plan.intent.summary;
  const localized = description && (locale === "zh-CN" ? /\p{Script=Han}/u.test(description) : !/\p{Script=Han}/u.test(description));
  const cover = summary.coverFileId ? media(projectId, summary.coverFileId) : artwork + "overview-cover.webp";
  const recent = summary.events.filter(event => ["plan.confirmed", "slot.published", "slot.failed", "slot.needs_attention", "run.completed"].includes(event.kind)).slice(0, 4);
  const highlights = summary.variants.filter(item => item.artifact && (summary.totals.pending ? item.status === "pending" || item.hasCandidate : true)).slice(0, 5);
  const animation = highlights.find(item => item.artifact?.preview?.kind === "animation")?.artifact;
  const projectState = summary.batch?.state ?? (summary.running ? "running" : summary.totals.pending ? "pending" : summary.next === "delivery" ? "ready" : "draft");
  return <>
    <header className="pw-hero pw-accent">
      <img className={summary.coverFileId ? "pw-hero-media pw-custom-cover" : "pw-hero-media"} src={cover} width={1728} height={576}
        alt="" fetchPriority="high" />
      <div className="pw-hero-body">
        <div><div className="pw-hero-title"><h1>{summary.project.name}</h1>
          <State value={projectState} /></div>
          <p>{localized ? description : summary.plan
            ? t(summary.totals.planned + " 个计划变体", summary.totals.planned + " planned variants")
            : t("从需求出发，规划并交付项目的像素素材。", "Plan and deliver pixel assets from a project brief.")}</p>
          {!!summary.groups.length && <div className="pw-category-links">{summary.groups.slice(0, 5).map(group =>
            <Link key={group.id} href={"scope?" + new URLSearchParams({ profile: group.id })}><Icon name={profileIcon(group.id)} />{profileLabel(group.id, t)}</Link>)}</div>}
        </div>
        <div className="pw-actions">
          {summary.jobs.length > 0 && summary.next !== "production" && <NextAction section="production" query={query} primary={false}>{t("查看生产", "View production")}</NextAction>}
          <NextAction section={summary.next} query={summary.next === "scope" ? undefined : query}>{nextLabel}</NextAction>
        </div>
      </div>
    </header>
    <Metrics totals={summary.totals} />
    <Panel title={t("资产覆盖", "Asset coverage")} icon="layers" description={t("按领域查看计划、产出及验收进度。", "Track planning, generation, and review by domain.")}>
      {summary.groups.length ? <CoverageTable summary={summary} /> : <Empty message={t("项目还没有资产计划。", "This project has no asset plan yet.")} />}
    </Panel>
    <div className="pw-split pw-equal-panels">
      <Panel title={t("继续工作", "Continue working")} icon="run">
        <div className="pw-work-callout"><Icon name={summary.totals.pending ? "sparkles" : "layers"} />
          <strong>{summary.totals.pending || summary.totals.generated}</strong>
          <span>{summary.totals.pending ? t("待验收", "Pending review") : t("已生成", "Generated")}</span>
          <p>{nextLabel}</p>
        </div>
        {highlights.length > 0 && <div className="pw-thumbs pw-work-preview">{animation ? <FrameStrip artifact={animation} /> :
          highlights.map(item => <Thumb key={item.id} fileId={item.artifact?.fileId} />)}</div>}
        <div className="pw-actions pw-end-actions">
          {summary.totals.pending > 0 && <NextAction section="review" query={new URLSearchParams([...query, ["status", "pending"]])} primary={false}>{t("查看待验收清单", "Review pending assets")}</NextAction>}
          {summary.next === "scope" ? <Link className="outline" href={"/?project=" + encodeURIComponent(projectId) + "#create"}><Icon name="edit" />{t("编辑需求", "Edit brief")}</Link>
            : <NextAction section={summary.next} query={query}>{nextLabel}</NextAction>}
        </div>
      </Panel>
      <Panel title={t("本批次记录", "Batch activity")} icon="clipboard" aside={localTools &&
        <Link className="pw-inline-link" href={"/studio/logs?project=" + encodeURIComponent(projectId)}>{t("执行日志", "Execution logs")}<Icon name="chevron-right" /></Link>}>
        {(summary.batch || summary.jobs.length > 0) && <div className="pw-work-callout">
          <Icon name="network" /><span>{summary.batch ? t("当前批次", "Current batch") : t("最近一次运行", "Latest run")}</span>
          <State value={summary.batch?.state ?? summary.jobs.at(-1)!.state} />
        </div>}
        {recent.length ? <Timeline events={recent} variants={summary.variants} />
          : <Empty message={t("确认范围后，这里会显示执行记录。", "Activity appears after scope confirmation.")} />}
      </Panel>
    </div>
  </>;
}
