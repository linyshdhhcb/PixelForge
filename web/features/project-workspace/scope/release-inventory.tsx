"use client";
import { formatMessage, planLocale } from "../../../shared/i18n/locale";

import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { MAX_RELEASE_ITEMS, type ReleaseOverview } from "../../../../src/contracts/release";
import { projectLink } from "../../projects/project-workspace-links";
import { post } from "../../../shared/api-client";
import { useProjectWorkspace } from "../project-shell";
import { errorCode, useRemote } from "../workspace-ui";

export function ReleaseInventory({ brief, onInventory }: { brief: string; onInventory?: (projectId: string) => void }) {
  const { t, base, projectId, locale } = useProjectWorkspace();
  const [open, setOpen] = useState(false);
  const panel = useRef<HTMLDetailsElement>(null);
  const openedInventory = useRef(false);
  const [number, setNumber] = useState(1);
  const [version, setVersion] = useState(0);
  const [pending, setPending] = useState<"save" | "outline" | "start" | "retry" | "export">();
  const [proposal, setProposal] = useState(false);
  const editor = useRef<HTMLTextAreaElement>(null);
  const [problem, setProblem] = useState("");
  const release = base + "/release";
  const { data, error } = useRemote<ReleaseOverview>(open ? release + "?group=" + number : release, version, open ? 5000 : 0);
  const hasInventory = Boolean(data?.counts?.expected);
  useEffect(() => {
    if (!hasInventory || openedInventory.current) return;
    openedInventory.current = true;
    onInventory?.(projectId);
    if (panel.current && !panel.current.open) panel.current.open = true;
  }, [hasInventory, onInventory, projectId]);
  const group = data?.groups.find(row => row.number === number);
  const completed = data?.groups.filter(row => row.state === "generated").length ?? 0;
  const state = {
    pending: t("待启动", "Not started"), queued: t("后台排队", "Queued"), planning: t("Agent 正在规划", "Agent planning"),
    producing: t("正在生成与质检", "Generating and checking"), generated: t("生成完成", "Generated"), blocked: t("需要处理", "Needs attention"),
  };
  const run = (section: "production" | "review", batchId: string) =>
    projectLink(projectId, section, new URLSearchParams({ batchId }));

  async function perform(action: typeof pending, work: () => Promise<void>) {
    setPending(action);
    setProblem("");
    try { await work(); }
    catch (failure) { setProblem(errorCode(failure)); }
    finally { setPending(undefined); setVersion(value => value + 1); }
  }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    const submitter = (event.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null;
    const action = submitter?.value === "outline" ? "outline" : "save";
    const input = { expectedCount: Number(values.get("count")), brief: values.get("inventory"), locale: planLocale(locale), productionMode: values.get("mode") };
    void perform(action, async () => {
      if (action === "outline") {
        const result = await post<{ brief: string }>(release + "/outline", input);
        if (editor.current) editor.current.value = result.brief;
        setProposal(true);
      } else await post(release + "/inventory", input);
    });
  }

  return <details ref={panel} className="pw-panel pw-release-panel" onToggle={event => setOpen(event.currentTarget.open)} id="release-inventory">
    <summary>{t("发布清单", "Release inventory")}</summary>
    {!open ? null : error ? <p role="alert">{t("发布清单暂不可用。", "Release inventory is unavailable.")}</p>
      : !data ? <p role="status">{t("正在读取发布清单…", "Loading release inventory…")}</p>
      : data.counts.expected === 0 ? <form className="pw-release-body" onSubmit={save}>
        <p>{t("每行填写「名称｜规格」。提交后后台自动拆组、规划、生成和质检，关闭页面也会继续。",
          "Use one Name | Brief per line. Planning, generation, and quality checks continue in the background after you submit.")}</p>
        <div className="pw-actions">
          <label className="pw-field">{t("目标数量", "Expected items")}<input name="count" type="number" min={1} max={MAX_RELEASE_ITEMS} required /></label>
          <label className="pw-field">{t("生成方式", "Production mode")}<select name="mode" defaultValue="agent">
            <option value="agent">Agent</option><option value="image">{t("图像模型（静态）", "Image model (stills)")}</option>
          </select></label>
        </div>
        <label className="pw-field">{t("目标素材清单", "Target asset list")}<textarea ref={editor} name="inventory" rows={7} required defaultValue={brief}
          aria-describedby="release-dependency-help" autoComplete="off"
          placeholder={t("苍雷裂地｜俯视蓝白雷击，地面电弧分叉…", "Thunder strike | Top-down lightning with branching arcs…")} /></label>
        <p id="release-dependency-help">{t("有依赖时可在行尾加「｜依赖：素材名称」，多个名称用顿号分隔。",
          "Add | Depends on: Asset name to keep linked items together. Separate multiple names with semicolons.")}</p>
        {proposal && <p role="status">{t("清单草稿已填入，可以提交生产。", "The inventory draft is ready to submit.")}</p>}
        <div className="pw-actions">
          <button type="submit" className="primary" value="save" disabled={Boolean(pending)}>
            {pending === "save" ? t("正在提交…", "Submitting…") : t("提交并自动生产", "Submit and start production")}
          </button>
          <button type="submit" className="outline" value="outline" disabled={Boolean(pending)}>
            {pending === "outline" ? t("正在提取…", "Extracting…") : t("从自由文本提取", "Extract from prose")}
          </button>
        </div>
      </form> : <div className="pw-release-body">
        <div className="pw-release-progress">
          <p role="status">{data.autoRun || completed === data.groups.length
            ? formatMessage(t("已完成 {0}/{1} 组 · {2} 项受阻", "{0}/{1} groups generated · {2} blocked items"), completed, data.groups.length, data.counts.blocked)
            : t("旧清单待启动。启动后会继续生产剩余组。", "Start this saved inventory to produce the remaining groups.")}</p>
          <progress value={data.counts.generated} max={data.counts.expected} aria-label={t("全清单生成进度", "Inventory production progress")} />
        </div>
        <dl className="pw-release-totals">
          <div><dt>{t("目标", "Expected")}</dt><dd>{data.counts.expected}</dd></div>
          <div><dt>{t("已规划", "Planned")}</dt><dd>{data.counts.planned}</dd></div>
          <div><dt>{t("已产出", "Generated")}</dt><dd>{data.counts.generated}</dd></div>
          <div><dt>{t("美术通过", "Art approved")}</dt><dd>{data.counts.accepted}</dd></div>
        </dl>
        <div className="pw-actions">
          <label className="pw-field">{t("发行分组", "Release group")}
            <select name="group" value={number} disabled={Boolean(pending)} onChange={event => {
              setProblem(""); setNumber(Number(event.target.value));
            }}>{data.groups.map(row => <option key={row.number} value={row.number}>
              {formatMessage(t("第 {0} 组", "Group {0}"), row.number)} · {row.generated}/{row.expected}
            </option>)}</select>
          </label>
          {!data.autoRun && completed < data.groups.length && <button type="button" className="primary" disabled={Boolean(pending)}
            onClick={() => void perform("start", async () => { await post(release + "/start", {}); })}>
            {pending === "start" ? t("正在启动…", "Starting…") : t("启动整份清单", "Start entire inventory")}
          </button>}
          <a className="outline" href={release + "/manifest"} download>{t("下载总清单", "Download inventory")}</a>
        </div>
        {group && <>
          <p className="pw-actions"><span className="pw-state" data-state={group.state === "generated" ? "succeeded" :
            group.state === "planning" || group.state === "producing" ? "running" : group.state}>{state[group.state]}</span>
            {formatMessage(t("阻塞 {0} 项 · 待返工 {1} 项", "{0} blocked · {1} need rework"), group.blocked, group.rework)}</p>
          {group.error && !problem && <p role="status">{group.state === "queued"
            ? t("暂时受限，后台会重试。", "Temporarily limited. The worker will try again.")
            : t("本组规划或入队遇到问题。", "This group could not be planned or queued.")} <code>{group.error}</code></p>}
          <div className="pw-actions">
            {group.canRetryPlanning && <button type="button" className="outline" disabled={Boolean(pending)}
              onClick={() => void perform("retry", async () => { await post(release + "/groups/" + number + "/retry-planning", {}); })}>
              {pending === "retry" ? t("正在重新排队…", "Requeuing…") : t("重试本组规划", "Retry group planning")}
            </button>}
            {group.batchId && group.batchState !== "draft" && <>
              <Link className="outline" href={run("production", group.batchId)}>{t("查看生产", "View production")}</Link>
              <Link className="outline" href={run("review", group.batchId)}>{t("去验收", "Review output")}</Link>
            </>}
            <button type="button" className="outline" disabled={Boolean(pending) || group.accepted !== group.expected}
              onClick={() => void perform("export", async () => {
                await post(release + "/groups/" + number + "/export", {});
              })}>{pending === "export" ? t("正在预检…", "Checking files…") : t("生成发行 ZIP", "Build release ZIP")}</button>
            {group.exportId && group.batchId && group.accepted === group.expected && <Link className="outline" href={projectLink(projectId, "delivery",
              new URLSearchParams({ batchId: group.batchId, exportId: group.exportId }))}>{t("打开交付包", "Open release ZIP")}</Link>}
          </div>
          {data.detail?.number === number && <ul className="pw-rows">{data.detail.items.map(row => <li className="pw-row" key={row.key}>
            <strong className="pw-fill">{row.name}</strong>
            <span>{row.blocked ? t("受阻", "Blocked") : row.rework ? t("待返工", "Rework") :
              row.required === 0 ? t("待规划", "Unplanned") :
              formatMessage(t("产出 {0}/{1} · 美术 {2}/{3}", "Output {0}/{1} · Art {2}/{3}"), row.generated, row.required, row.accepted, row.required)}</span>
          </li>)}</ul>}
        </>}
      </div>}
    {problem && <p role="alert">{problem === "coverage_incomplete" ? t("数量不匹配，或本组仍有未通过美术验收的修订。",
      "The count does not match, or some revisions still need art approval.") :
      problem === "revision_conflict" ? t("清单、风格或规划状态已变更。", "The inventory, style, or planning state changed.") :
      t("操作未完成。", "The operation did not complete.") + " " + problem}</p>}
  </details>;
}
