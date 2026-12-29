"use client";
import { formatMessage } from "../../shared/i18n/locale";

import * as Dialog from "@radix-ui/react-dialog";
import Link from "next/link";
import { useId, useState } from "react";
import { WorkspaceIcon as Icon } from "../../shared/ui/workspace-icon";
import { projectSections, type ProjectSection } from "../projects/project-workspace-links";
import { useProjectWorkspace } from "./project-shell";

const descriptions: Record<ProjectSection, [string, string]> = {
  overview: ["查看需求与资产构成", "Brief and asset breakdown"],
  scope: ["检查素材清单与变体", "Assets and variants"],
  style: ["核对配色、规格与依赖", "Palette, specs and dependencies"],
  production: ["跟踪进度，恢复任务", "Progress and recovery"],
  review: ["预览动画，比较修订", "Preview and compare revisions"],
  delivery: ["选择素材，打包下载", "Select and download assets"],
};

export function WorkflowTools({ href, previous }: {
  href: (page: ProjectSection) => string;
  previous: string | null;
}) {
  const { summary, t, offline } = useProjectWorkspace();
  const [open, setOpen] = useState(false);
  const id = useId();
  const inventory = summary?.wholeProject ? summary.projectInventory : null;
  const expected = inventory?.expected ?? summary?.totals.planned ?? 0;
  const generated = inventory?.generated ?? summary?.totals.generated ?? 0;
  const blocked = Boolean(inventory?.blocked || summary?.totals.failed || summary?.batch?.state === "blocked");
  const planning = ["running", "queued"].includes(summary?.creation?.state ?? "");
  const suggested = !summary || offline || planning ? undefined : blocked || summary.running ? "production" : summary.next;
  const label = t("工作流工具", "Workflow tools");
  return <Dialog.Root open={open} onOpenChange={setOpen}>
    <Dialog.Trigger className="pw-tool-trigger" aria-label={label} type="button">
      <Icon name="grid" /><span>{label}</span><span className="pw-short">{t("工具", "Tools")}</span><Icon name="chevron-down" />
    </Dialog.Trigger>
    <Dialog.Portal>
      <Dialog.Overlay className="pw-tool-scrim" />
      <Dialog.Content className="pw-tools" aria-describedby={undefined}>
        <header>
          <Dialog.Title>{label}</Dialog.Title>
          <Dialog.Close type="button" aria-label={t("关闭工作流工具", "Close workflow tools")}><Icon name="close" /></Dialog.Close>
          <div className="pw-tools-meta">
            <span data-warn={offline || blocked}><Icon name={offline || blocked ? "alert" : planning || summary?.running ? "clock" : "layers"} />
              {offline ? t("连接中断", "Offline") : planning ? t("正在规划", "Planning")
                : expected ? formatMessage(t("已生成 {0} / {1}", "{0} / {1} generated"), generated, expected)
                : summary ? t("尚无产物", "No outputs yet") : t("正在加载…", "Loading…")}
            </span>
            {summary && <strong title={summary.project.name}>{summary.project.name}</strong>}
          </div>
        </header>
        <nav aria-label={t("项目导航", "Project navigation")}>
          {projectSections.map(([page, zh, en, icon]) => {
            const name = t(zh, en);
            const badge = page === suggested ? t("推荐", "Next") : page === previous ? t("上次", "Recent") : "";
            const description = id + "-" + page;
            return <Link key={page} href={href(page)} prefetch={false} aria-label={name} aria-describedby={description}
              data-tool={page} data-next={page === suggested} onNavigate={() => {
                setOpen(false);
                window.scrollTo({ top: 0, behavior: "instant" });
              }}>
              <span className="pw-tool-icon"><Icon name={icon} /></span>
              <span className="pw-tool-text" id={description}><strong><span aria-hidden="true">{name}</span>{badge && <small>{badge}</small>}</strong>
                <span>{t(...descriptions[page])}</span></span>
              <Icon name="chevron-right" />
            </Link>;
          })}
        </nav>
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
}
