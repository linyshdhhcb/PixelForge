"use client";
import { formatMessage } from "../../shared/i18n/locale";

import Link from "next/link";
import { projectLink } from "../projects/project-workspace-links";
import { WorkspaceIcon as Icon } from "../../shared/ui/workspace-icon";
import { media, useProjectWorkspace } from "./project-shell";
import { artwork, Empty, FrameStrip, NextAction, Panel, profileIcon, profileLabel, projectProgress, scopeQuery, State, Thumb } from "./workspace-ui";

export function Overview() {
  const { projectId, summary, offline, t, locale } = useProjectWorkspace();
  if (!summary) return offline ? null : <p role="status">{t("正在读取项目…", "Loading project…")}</p>;
  const query = scopeQuery(summary);
  const nextLabel = {
    scope: t("确认产出范围", "Confirm scope"), production: t("查看生产", "View production"),
    review: t("继续验收", "Continue review"), delivery: t("查看交付", "View delivery"),
  }[summary.next];
  const plan = summary.plan ?? summary.latest;
  const description = summary.wholeProject ? null : plan?.plan.intent.summary;
  const localized = description && (locale === "zh-CN" ? /\p{Script=Han}/u.test(description) : !/\p{Script=Han}/u.test(description));
  const brief = summary.wholeProject ? summary.projectBrief
    : summary.latest?.prompt && (!summary.plan || summary.plan.planId === summary.latest.planId) ? summary.latest.prompt : null;
  const cover = summary.coverFileId ? media(projectId, summary.coverFileId) : artwork + "river-workshop.webp";
  const inventory = summary.projectInventory;
  const projectState = inventory ? projectProgress(inventory, summary.running)
    : (summary.batch?.state ?? (summary.running ? "running" : summary.totals.pending ? "pending" : summary.next === "delivery" ? "ready" : "draft"));
  const scope = summary.wholeProject ? t("整个项目", "Entire project")
    : summary.batch ? t("当前批次", "Selected batch") : t("当前计划", "Selected plan");

  return <>
    <header className="pw-hero">
      <img className={summary.coverFileId ? "pw-hero-media pw-custom-cover" : "pw-hero-media"} src={cover} width={1600} height={533}
        alt="" fetchPriority="high" />
      <div className="pw-hero-body">
        <div>
          <State value={projectState} />
          <h1>{summary.project.name}</h1>
          <div className="pw-hero-counts">
            <Link href={"/library?" + new URLSearchParams({ project: projectId })}><Icon name="layers" />{t("资产库素材", "Assets in library")} {summary.libraryAssetCount ?? 0}</Link>
            {summary.totals.generated > 0 && <Link href={projectLink(projectId, "review", query)}>
              <Icon name="shield" />{t("质检通过", "QA passed")} {summary.totals.passed} / {summary.totals.planned}
            </Link>}
          </div>
          {inventory ? <p>{t("发布清单已生成", "Release inventory generated")} {inventory.generated} / {inventory.expected}
            {" · "}{t("美术通过", "Art approved")} {inventory.accepted}</p> : null}
        </div>
        <NextAction section={summary.next} query={summary.next === "scope" ? undefined : query}>
          {nextLabel}
        </NextAction>
      </div>
    </header>
    <Panel title={t("Agent 理解的目标", "Agent’s understanding")} icon="sparkles" className="pw-intent-panel">
      <p>{summary.history ? formatMessage(t("项目包含 {1} 个变体，已生成 {0} 个。", "Generated {0} of {1} project variants."), summary.totals.generated, summary.totals.planned) : summary.wholeProject && inventory ? formatMessage(t("发布清单包含 {0} 项素材，已规划 {1} 项。", "The release lists {0} assets, with {1} planned."), inventory.expected, inventory.planned) : localized ? description : plan
        ? t("当前计划已将需求转换为可执行的资产规格和变体。", "The current plan translates the brief into asset specifications and variants.")
        : t("提交需求后，Agent 会在这里归纳目标并规划资产。", "Once you submit a brief, the Agent will summarize the goals and plan the assets here.")}</p>
      {brief && <details className="pw-secondary-disclosure"><summary>{summary.wholeProject ? t("查看项目需求", "View project brief")
        : t("查看原始需求", "View original brief")}</summary><p>{brief}</p></details>}
    </Panel>
    <Panel title={t("资产构成", "Asset breakdown")} description={summary.groups.length ? scope : undefined} icon="layers"
      aside={summary.libraryAssetCount ? <Link className="outline" href={"/library?" + new URLSearchParams({ project: projectId })}>
        {t("查看全部项目素材", "View all project assets")}
      </Link> : plan && <NextAction section="scope" query={query} primary={false}>{t("查看资产计划", "View asset plan")}</NextAction>}>
      {summary.groups.length ? <ul className="pw-domain-shelf">{summary.groups.map(group => {
        const variants = summary.variants.filter(item => item.slot.spec.profile === group.id);
        const representative = variants.find(item => item.artifact)?.artifact;
        const names = [...new Set(variants.map(item => item.slot.spec.name))];
        const filters = new URLSearchParams([...query, ["profile", group.id]]);
        const target = summary.wholeProject && representative ? "review" : "scope";
        return <li key={group.id} data-profile={group.id}><Link href={projectLink(projectId, target, filters)}>
          <div className="pw-domain-art" aria-hidden="true">{representative?.preview?.kind === "animation"
            ? <FrameStrip artifact={representative} count={3} sampleAcrossClip /> : <Thumb fileId={representative?.fileId} icon={profileIcon(group.id)} />}</div>
          <div className="pw-domain-caption"><Icon name={profileIcon(group.id)} /><strong>{profileLabel(group.id, t)}</strong>
            <small>{group.planned} {t("个变体", "variants")}</small></div>
          {!!names.length && <p>{names.slice(0, 3).join(" · ")}{names.length > 3 && formatMessage(t(" 等 {1} 项", " and {0} more"), names.length - 3, names.length)}</p>}
        </Link></li>;
      })}</ul> : <Empty message={t("项目还没有资产计划。", "This project has no asset plan yet.")} />}
    </Panel>
  </>;
}
