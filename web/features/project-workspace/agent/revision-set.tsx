"use client";
import { useEffect, useState, useRef, type FormEvent } from "react";
import Link from "next/link";
import { api, post } from "../../../shared/api-client";
import { WorkspaceIcon as Icon } from "../../../shared/ui/workspace-icon";
import { useProjectWorkspace, media } from "../project-shell";
import type { SlotOutput } from "../../../../src/contracts/asset-plan";
import { AssetPreview } from "../../../shared/assets/asset-preview";
import { copy } from "../../../shared/copy/prop-copy";
import { studioCopy } from "../../../shared/copy/studio-copy";
import { Notice, errorCode, FrameStrip } from "../workspace-ui";
import "./revision-set.css";

type Item = { slot: string; id: string; name: string; files: { fileKey: string; id: string }[] };
type Snapshot = {
  enabled: boolean;
  current: { id: string | null; epoch: number };
  set?: {
    id: string;
    state: string;
    previous: string | null;
    jobId: string;
    conflict: boolean;
    total: number;
    patches: number;
    reused: number;
    reassembled: number;
    rebuild: number;
    calls: number;
    budget: number;
    ms: number;
    error: string | null;
    entries?: Item[];
    plan: { id: string; method: string; next?: string }[];
  };
};
export function useRevisionSet(base: string) {
  const url = base + "/revision-sets";
  const [open, setOpen] = useState(false),
    [data, setData] = useState<Snapshot>(),
    [problem, setProblem] = useState(""),
    [busy, setBusy] = useState(false);
  const retry = useRef(0);
  const [tick, bump] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    const seq = ++retry.current;
    let timer: ReturnType<typeof setTimeout>;
    async function read() {
      try {
        const snapshot = await api<Snapshot>(url, { signal: controller.signal });
        if (seq !== retry.current) return;
        setData(snapshot);
        setProblem("");
        if (["queued", "running"].includes(snapshot.set?.state ?? "")) timer = setTimeout(read, 1200);
      } catch (e) {
        if (seq === retry.current && !controller.signal.aborted) setProblem(errorCode(e));
      }
    }
    void read();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [url, tick]);
  const send = async (path: string, input: unknown) => {
    if (busy) return false;
    setBusy(true);
    setProblem("");
    retry.current++;
    try {
      const result = await post<Snapshot>(url + path, input);
      setData(result);
      bump((v) => v + 1);
      return true;
    } catch (e) {
      setProblem(errorCode(e));
      return false;
    } finally {
      setBusy(false);
    }
  };
  return { available: !!data?.set, open, setOpen, data, problem, busy, url, send, reload: () => bump((v) => v + 1) };
}
export function RevisionSetComposer({ panel }: { panel: ReturnType<typeof useRevisionSet> }) {
  const { projectId, t, refresh } = useProjectWorkspace();
  const [draft, write] = useState("");
  const { data, busy, problem, send, url } = panel;
  if (!data?.set) return null;
  const { current, set: s } = data;
  const pending = s.state === "running" || s.state === "queued";
  const active = current.id === s.id,
    redo = s.previous === s.id && !active;
  const map = s.entries?.find((e) => e.slot === "set:layout")?.files.find((f) => f.fileKey === "prop");
  const target = active ? s.previous : s.id;
  const resume = s.state === "failed" || s.state === "cancelled";
  async function apply() {
    if (!target || !current) return;
    if (await send("/apply", { id: target, expected: current.id, epoch: current.epoch })) {
      refresh();
      if (target !== s.id) panel.reload();
    }
  }
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!draft.trim() || busy || pending || !current.id || !data?.enabled) return;
    if (await send("", { kind: "modify", baseId: current.id, epoch: current.epoch, instruction: draft.trim() }))
      write("");
  }
  return (
    <form className="aw-composer aw-set" onSubmit={submit} aria-busy={busy}>
      <div className="aw-compose-target">
        <strong>
          <Icon name="layers" />
          {t("整套修改", "Edit set")}
        </strong>
        <span>
          {s.total} {t("项素材", "assets")}
        </span>
        <button type="button" className="outline" onClick={() => panel.setOpen(false)}>
          {t("返回单项", "Single asset")}
        </button>
      </div>
      <div className="aw-set-body">
        {map && (
          <a href={media(projectId, map.id)} target="_blank" rel="noreferrer">
            <img src={media(projectId, map.id)} width="112" height="96" alt={t("查看地图原图", "Open full map")} />
          </a>
        )}
        <div>
          <p role="status">
            {pending
              ? t("正在处理", "Working")
              : active
                ? t("当前交付版", "Current release")
                : s.conflict
                  ? t("基底已变化，请重新提交", "Base changed. Submit again.")
                  : s.state === "succeeded"
                    ? t("候选已就绪", "Candidate ready")
                    : t("任务中断", "Interrupted")}
            {s.patches > 0 && (
              <>
                {" "}
                · {t("修改", "Edited")} {s.patches} · {t("复用", "Reused")} {s.reused} ·{" "}
                {t("待重组", "Awaiting assembly")} {s.rebuild} · {t("已重组", "Assembled")} {s.reassembled}
              </>
            )}
          </p>
          <p>
            {t("模型调用", "Model calls")} {s.calls}/{s.budget} · {(s.ms / 1000).toFixed(1)} s
          </p>
          <div className="aw-compose-target">
            {target && !s.conflict && s.state === "succeeded" && (
              <button className="outline" type="button" disabled={busy} onClick={apply}>
                {active
                  ? t("撤销整套修改", "Undo set")
                  : redo
                    ? t("重做整套修改", "Redo set")
                    : t("采用整套修改", "Apply set")}
              </button>
            )}
            {current.id && (
              <a className="outline" download href={url + "/" + current.id + "/download"}>
                <Icon name="download" />
                {t("下载当前版", "Download release")}
              </a>
            )}
            {current.id && (
              <Link className="outline" href={"/library?project=" + projectId + "&deliverySet=" + current.id}>
                {t("查看交付版", "Release library")}
              </Link>
            )}
            {resume && (
              <button
                className="outline"
                disabled={busy}
                type="button"
                onClick={() => send("/" + s.id + "/resume", {})}
              >
                {t("继续处理", "Resume")}
              </button>
            )}
          </div>
        </div>
      </div>
      {s.error && <Notice code={s.error} />}
      {problem && (
        <div role="alert">
          <Notice code={problem} />
          <button type="button" className="outline" onClick={panel.reload}>
            {t("刷新状态", "Refresh status")}
          </button>
        </div>
      )}
      {current.id && data.enabled && (
        <div className="aw-compose-field">
          <Icon name="sparkles" />
          <textarea
            rows={2}
            name="setInstruction"
            aria-label={t("整套修改要求", "Set instructions")}
            value={draft}
            maxLength={4096}
            disabled={busy || pending}
            placeholder={t(
              "说明要换的配色、服装和需要保留的内容…",
              "Describe colors, costumes and what must stay unchanged…",
            )}
            onChange={(e) => write(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing && e.nativeEvent.keyCode !== 229) {
                e.preventDefault();
                if (!e.repeat) e.currentTarget.form?.requestSubmit();
              }
            }}
          />
          <button className="aw-send" type="submit" disabled={busy || pending || draft.trim().length < 2}>
            {t("发送", "Send")}
            <Icon name="arrow" />
          </button>
        </div>
      )}
    </form>
  );
}
type RecordView = { slot: string; method: string; reason: string; output: SlotOutput; previous?: SlotOutput };
export function RevisionSetView({ panel }: { panel: ReturnType<typeof useRevisionSet> }) {
  const { projectId, t, locale } = useProjectWorkspace(),
    s = panel.data!.set!;
  const [chosen, pick] = useState<string>("set:layout"),
    [old, compare] = useState(false),
    [snapshot, update] = useState<{ url: string; items: RecordView[] }>(),
    [error, issue] = useState(""),
    [tick, retry] = useState(0);
  const view = useRef<HTMLElement>(null);
  const id = s.state === "succeeded" ? s.id : panel.data!.current.id;
  const url = panel.url + "/" + id + "/preview";
  useEffect(() => {
    if (!id) return;
    const controller = new AbortController();
    issue("");
    api<RecordView[]>(url, { signal: controller.signal })
      .then((items) => {
        if (!controller.signal.aborted) update({ url, items });
      })
      .catch((e) => {
        if (!controller.signal.aborted) issue(errorCode(e));
      });
    return () => controller.abort();
  }, [url, id, tick]);
  const list = snapshot?.url === url ? snapshot.items : [],
    selected = list.find((a) => a.slot === chosen) ?? list[0];
  const out = old && selected?.previous ? selected.previous : selected?.output;
  const caption = (a: RecordView) =>
    a.reason === "existing_costume"
      ? t("复用已有换装", "Existing outfit")
      : a.method === "palette"
        ? t("局部换色", "Palette edit")
        : a.method === "costume"
          ? t("换装", "Outfit")
          : a.method === "map"
            ? t("地图重组", "Reassembled")
            : a.method === "reuse"
              ? t("直接复用", "Reused")
              : t("原稿", "Original");
  const title = id === panel.data!.current.id ? t("交付版", "Release") : t("候选版", "Candidate");
  return (
    <div className="cr-grid cr-work">
      <section className="cr-canvas">
        <header className="aw-header">
          <div className="aw-heading">
            <Icon name="sparkles" />
            <h1>{t("整套修改", "Edit set")}</h1>
          </div>
          <a className="aw-mobile-assets outline" href="#aw-outputs">
            {t("产物", "Outputs")} · {s.total}
          </a>
        </header>
        <section className="aw-preview" ref={view} tabIndex={-1}>
          <header>
            <h2>{out?.title ?? title}</h2>
            {selected?.previous && (
              <div className="aw-filter" role="group" aria-label={t("版本对比", "Compare versions")}>
                <button type="button" aria-pressed={old} onClick={() => compare(true)}>
                  {t("原稿", "Original")}
                </button>
                <button type="button" aria-pressed={!old} onClick={() => compare(false)}>
                  {title}
                </button>
              </div>
            )}
          </header>
          {error ? (
            <div role="alert">
              <Notice code={error} />
              <button className="outline" type="button" onClick={() => retry((v) => v + 1)}>
                {t("重试", "Retry")}
              </button>
            </div>
          ) : out ? (
            <AssetPreview
              key={out.revisionId}
              image={out}
              src={media(projectId, out.fileId)}
              preview={out.preview}
              t={copy[locale]}
              studio={studioCopy[locale]}
              autoPlay="all"
              reviewControls
              scrub
              maxPreviewSize={336}
            />
          ) : (
            <p role="status">{t("正在读取版本…", "Loading version…")}</p>
          )}
        </section>
        <div className="aw-conversation">
          <RevisionSetComposer panel={panel} />
        </div>
      </section>
      <aside className="aw-panel aw-outputs" id="aw-outputs" aria-labelledby="aw-output-title">
        <header className="aw-header">
          <div className="aw-heading">
            <Icon name="layers" />
            <h2 id="aw-output-title">
              {title} · {s.total}
            </h2>
          </div>
        </header>
        <ul className="aw-assets">
          {list.map((item) => (
            <li key={item.slot}>
              <button
                type="button"
                className="aw-asset"
                aria-pressed={selected === item}
                onClick={() => {
                  pick(item.slot);
                  compare(false);
                  view.current?.focus({ preventScroll: true });
                  view.current?.scrollIntoView({ block: "nearest" });
                }}
              >
                <FrameStrip artifact={item.output} count={1} />
                <span className="aw-asset-name">
                  <strong>{item.output.title}</strong>
                  <small>{caption(item)}</small>
                </span>
                <Icon name="chevron-right" className="aw-asset-arrow" />
              </button>
            </li>
          ))}
        </ul>
      </aside>
    </div>
  );
}
