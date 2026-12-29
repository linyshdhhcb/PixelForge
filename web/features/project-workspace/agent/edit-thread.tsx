"use client";
import { formatMessage } from "../../../shared/i18n/locale";

import { useEffect, useRef, useState } from "react";
import { api, post } from "../../../shared/api-client";
import { media, useProjectWorkspace } from "../project-shell";
import { AssetPreview } from "../../../shared/assets/asset-preview";
import { copy } from "../../../shared/copy/prop-copy";
import { studioCopy } from "../../../shared/copy/studio-copy";
import { WorkspaceIcon as Icon } from "../../../shared/ui/workspace-icon";
import { Notice, errorCode } from "../workspace-ui";
import type { Variant } from "../types";

type Revision = {
  id: string;
  number: number;
  status: string;
  parentId: string | null;
  baseId: string | null;
  parts: string[];
  locked: string[];
  editable: boolean;
  files: { id: string; fileKey: string }[];
  animation: boolean;
  active: boolean;
};
type Job = { id: string; state: string; code: string | null; candidateId: string | null; parentId: string };
type History = { enabled: boolean; activeId: string; revisions: Revision[]; jobs: Job[] };
export const layered = (v?: Variant) =>
  !!(v?.artifact && v.slot.spec.profile === "prop" && (v.slot.engine?.stillArt || v.slot.engine?.motionArt));
const busy = (s: string) => s === "queued" || s === "running";
function saved(key: string) {
  try {
    return sessionStorage.getItem(key);
  } catch {
    return null;
  }
}

export function useEditThread(item?: Variant) {
  const { base, refresh } = useProjectWorkspace();
  const id = layered(item) ? item?.artifact?.assetId : undefined;
  const path = id ? base + "/assets/" + id : "";
  const key = "pixelforge:versions:" + path;
  const [record, setRecord] = useState<{ path: string; data: History }>();
  const data = record?.path === path ? record.data : undefined;
  const [cursor, setCursor] = useState<{ path: string; id: string; redo: string[] }>();
  const [tick, reload] = useState(0);
  const [problem, setProblem] = useState("");
  const [pending, setPending] = useState(false);
  const [locks, setLocks] = useState<string[]>([]);
  const lockCache=useRef(new Map<string,string[]>());
  const [dependents, setDependents] = useState(0);
  const job = useRef("");
  const live = useRef(path);
  const [compare, setCompare] = useState(false);
  const active = data?.revisions.find((r) => r.id === data.activeId);
  const selected =
    data?.revisions.find((r) => r.status !== "rejected" && r.id === (cursor?.path === path ? cursor.id : null)) ??
    active;
  const parent = data?.revisions.find((r) => r.id === selected?.parentId);
  const stale = !!selected && selected.status === "candidate" && selected.baseId !== data?.activeId;
  function select(r: Revision, redo: string[] = []) {
    setCursor({ path, id: r.id, redo });
    setLocks(r.locked);
    setProblem("");
    setCompare(false);
    try {
      sessionStorage.setItem(key, r.id);
    } catch {}
  }
  useEffect(() => {
    live.current = path;
    job.current = saved(key + ":job") ?? "";
    setProblem("");
    setCompare(false);
    setDependents(0);
    setPending(false);
    setLocks([]);
    const url = new URL(window.location.href);
    const linked = url.searchParams.get("editRevision");
    if (linked && path) {
      url.searchParams.delete("editRevision");
      window.history.replaceState(window.history.state, "", url);
      try {
        sessionStorage.setItem(key, linked);
      } catch {}
    }
    setCursor({ path, id: linked ?? saved(key) ?? "", redo: [] });
    return () => {
      live.current = "";
    };
  }, [path, key]);
  useEffect(() => {
    if (!path) return;
    let timer: number | undefined;
    const controller = new AbortController();
    async function read() {
      try {
        const h = await api<History>(path + "/edit-history", { signal: controller.signal });
        if (controller.signal.aborted) return;
        setRecord({ path, data: h });
        const current = h.jobs.find((j) => j.id === job.current);
        if (current && !busy(current.state)) {
          job.current = "";
          try {
            sessionStorage.removeItem(key + ":job");
          } catch {}
          const candidate = h.revisions.find((r) => r.id === current.candidateId);
          if (candidate) select(candidate);
          else setProblem(current.code ?? "validation_failed");
        }
        if (h.jobs.some((j) => busy(j.state))) timer = window.setTimeout(read, 1250);
      } catch (err) {
        if (!controller.signal.aborted) setProblem(errorCode(err));
      }
    }
    void read();
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [path, key, tick, item?.artifact?.revisionId]);
  useEffect(() => {
    if (selected) setLocks(lockCache.current.get(path+":"+selected.id)??selected.locked);
  }, [selected?.id]);
  const loading = !!path && !data;
  const working = pending || !!data?.jobs.some((j) => busy(j.state));
  async function submit(instruction: string) {
    if (!selected || !data || stale || working || !data.enabled) throw Error("revision_conflict");
    const result = await post<{ id: string }>(path + "/revision-plans", {
      sourceRevisionId: selected.id,
      instruction,
      autoGenerate: true,
      edit: { version: "parts/1", expectedActiveRevisionId: data.activeId, lockedParts: locks },
    });
    try {
      sessionStorage.setItem(key + ":job", result.id);
    } catch {}
    if (live.current !== path) return;
    job.current = result.id;
    setRecord((prev) =>
      prev?.path === path
        ? {
            path,
            data: {
              ...prev.data,
              jobs: [
                { id: result.id, state: "queued", candidateId: null, parentId: selected.id, code: null },
                ...prev.data.jobs.filter((j) => j.id !== result.id),
              ],
            },
          }
        : prev,
    );
    setProblem("");
    setDependents(0);
    reload((n) => n + 1);
  }
  async function adopt(r: Revision) {
    setPending(true);
    try {
      const result = await post<{ affectedDependents: unknown[] }>(path + "/reviews", {
        revisionId: r.id,
        decision: r.status === "candidate" ? "approve" : "promote",
        expectedActiveRevisionId: data?.activeId,
      });
      if (live.current !== path) return;
      select(r);
      setDependents(result.affectedDependents.length);
      refresh();
    } catch (err) {
      if (live.current === path) setProblem(errorCode(err));
    } finally {
      if (live.current === path) {
        setPending(false);
        reload((n) => n + 1);
      }
    }
  }
  const redo = cursor?.path === path ? cursor.redo : [];
  return {
    data,
    active,
    selected,
    parent,
    loading,
    working,
    problem,
    stale,
    select,
    submit,
    adopt,
    compare,
    setCompare,
    locks,
    setLocks:(next:string[])=>{
      if(selected)lockCache.current.set(path+":"+selected.id,next);
      setLocks(next);
    },
    dependents,
    retry: () => {
      setProblem("");
      reload((n) => n + 1);
    },
    undo: () => {
      if (parent && selected) select(parent, [selected.id, ...redo]);
    },
    redo: redo[0]
      ? () => {
          const next = data?.revisions.find((r) => r.id === redo[0]);
          if (next) select(next, redo.slice(1));
        }
      : undefined,
  };
}
export type Thread = ReturnType<typeof useEditThread>;

export function VersionPreview({ item, thread: h }: { item: Variant; thread: Thread }) {
  const { t, projectId, locale } = useProjectWorkspace();
  const { data, selected: r, active } = h;
  if (!data || !r || !active)
    return (
      <div role="status" className="aw-version">
        {h.problem ? (
          <>
            <Notice code={h.problem} />
            <button className="outline" onClick={h.retry}>
              {t("重新读取", "Retry")}
            </button>
          </>
        ) : (
          t("正在读取修订…", "Loading versions…")
        )}
      </div>
    );
  const original = data.revisions.find((v) => v.id === item.originalRevisionId) ?? active;
  const file = (v: Revision, k: string) => v.files.find((f) => f.fileKey === k)?.id;
  const candidate = r.status === "candidate";
  const format = r.animation ? "gif" : "png";
  function preview(v: Revision) {
    const output = item.artifact!,
      pic = file(v, "prop");
    if (!pic) return null;
    return (
      <section key={v.id} className="aw-version-picture">
        <strong>
          {v.active
            ? t("当前采用", "Active")
            : v.status === "candidate"
              ? t("候选", "Candidate")
              : t("历史版本", "History")}{" "}
          · V{v.number}
        </strong>
        <AssetPreview
          image={{ title: item.slot.spec.name, width: output.width, height: output.height }}
          src={media(projectId, pic)}
          preview={output.preview}
          t={copy[locale]}
          studio={studioCopy[locale]}
          autoPlay="all"
          reviewControls
          scrub
          maxPreviewSize={h.compare ? 188 : 280}
        />
      </section>
    );
  }
  const other = r.id === original.id ? active : original;
  return (
    <div className="aw-version" data-revision={r.id}>
      <div className="aw-version-line">
        <div role="group" aria-label={t("版本记录", "Revision history")} className="aw-version-tabs">
          {data.revisions
            .filter((v) => v.status !== "rejected")
            .map((v) => (
              <button
                type="button"
                key={v.id}
                aria-pressed={v.id === r.id}
                title={
                  (v.active
                    ? t("已采用", "Active")
                    : v.status === "candidate"
                      ? t("候选", "Candidate")
                      : t("历史版本", "History")) +
                  " V" +
                  v.number
                }
                onClick={() => h.select(v)}
              >
                V{v.number}
                {v.active && <span>{t("采用中", "Active")}</span>}
              </button>
            ))}
        </div>
        {other.id !== r.id && (
          <button type="button" className="outline" aria-pressed={h.compare} onClick={() => h.setCompare(!h.compare)}>
            {h.compare ? t("单独预览", "Single view") : t("对比原稿", "Compare original")}
          </button>
        )}
      </div>
      <div className="aw-version-pics">
        {h.compare && other.id !== r.id && preview(other)}
        {preview(r)}
      </div>
      <div className="aw-version-line">
        <button className="outline" type="button" disabled={!h.parent || h.working} onClick={h.undo}>
          {t("撤销本轮", "Undo edit")}
        </button>
        <button className="outline" type="button" disabled={!h.redo || h.working} onClick={h.redo}>
          {t("重做", "Redo")}
        </button>
        {[format, ...(r.animation ? ["png"] : []), "aseprite", "json"].map((f) => {
          const fid = file(r, f === "aseprite" ? "aseprite-source" : f === "json" ? "metadata" : "prop");
          if (!fid) return null;
          return (
            <a
              className="outline"
              download
              key={f}
              data-format={f}
              href={
                media(projectId, fid) +
                "/download?" +
                new URLSearchParams({
                  format: f,
                  name: "asset-v" + r.number,
                  ...(candidate ? { candidate: r.id } : {}),
                })
              }
            >
              {f === format && <Icon name="download" />}
              {f === format ? (candidate ? t("下载候选 ", "Candidate ") : t("下载 ", "Download ")) : ""}
              {f.toUpperCase()}
            </a>
          );
        })}
        {!r.active && (
          <button className="primary" disabled={h.working || h.stale} type="button" onClick={() => void h.adopt(r)}>
            {candidate ? t("采用此版", "Adopt version") : t("恢复此版", "Restore version")}
          </button>
        )}
      </div>
      {h.working && (
        <p role="status">{t("正在修改所选图层并核对保护范围…", "Revising layers and checking protected pixels…")}</p>
      )}
      {h.stale && (
        <p role="alert">
          {t(
            "其他窗口已采用新版。此候选已保留，请切到当前版本继续修改。",
            "The active version changed. Your candidate is saved. Select the active version to continue.",
          )}
        </p>
      )}
      {h.dependents > 0 && (
        <p role="status">
          {formatMessage(t("有 {0} 个依赖版本需要复核。", "Review {0} dependent versions."), h.dependents)}
        </p>
      )}
      {h.problem && <Notice code={h.problem} />}
      {data.enabled && r.editable ? (
        <details className="aw-version-lock">
          <summary>
            {t("锁定部件", "Lock parts")} · {h.locks.length} / {r.parts.length}
          </summary>
          <div className="aw-version-line">
            {r.parts.map((name) => (
              <label key={name}>
                <input
                  type="checkbox"
                  checked={h.locks.includes(name)}
                  onChange={(e) =>
                    h.setLocks(e.target.checked ? [...h.locks, name] : h.locks.filter((x) => x !== name))
                  }
                />
                {name}
              </label>
            ))}
          </div>
        </details>
      ) : (
        <p>
          {t(
            "此版本支持预览和下载，当前无法按部件修改。",
            "Preview and downloads are available. Layer editing is unavailable for this version.",
          )}
        </p>
      )}
    </div>
  );
}
