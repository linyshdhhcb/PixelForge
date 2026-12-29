"use client";

import { useLayoutEffect, useRef, useState } from "react";
import type { ReferenceResult } from "../../../../../src/contracts/reference-derivation";
import { DownloadError, downloadFile, downloadIssue } from "../../../../shared/assets/download-file";
import { WorkspaceIcon as Icon } from "../../../../shared/ui/workspace-icon";
import { media, useProjectWorkspace } from "../../project-shell";

type Format = "gif" | "png";

export function ReferenceDownload({ result }: { result: ReferenceResult }) {
  const { projectId, t } = useProjectWorkspace();
  const { fileId, revisionId } = result;
  const available = result.projectId === projectId && result.mode === "idle" && result.status === "approved" &&
    !!fileId && !!revisionId;
  const pending = useRef<AbortController | null>(null);
  const [busy, setBusy] = useState<Format>();
  const [error, setError] = useState("");

  useLayoutEffect(() => {
    setBusy(undefined);
    setError("");
    return () => { pending.current?.abort(); pending.current = null; };
  }, [projectId, revisionId, fileId, available]);

  async function save(format: Format) {
    if (!available || pending.current) return;
    const request = new AbortController();
    pending.current = request;
    setBusy(format);
    setError("");
    try {
      const filename = revisionId + (format === "gif" ? "-animation.gif" : "-atlas.png");
      await downloadFile(media(projectId, fileId) + "/download?format=" + format, filename, request.signal);
    } catch (e) {
      if (request.signal.aborted) return;
      const invalidGif = format === "gif" && e instanceof DownloadError && e.status === 422;
      setError(downloadIssue(e, t) ?? (invalidGif
        ? t("无法转换 GIF，请下载 PNG 序列图。", "Couldn’t convert to GIF. Download the PNG sheet instead.")
        : t("下载失败，请重试或重新选择版本。", "Download failed. Retry or select the version again.")));
    } finally {
      if (pending.current === request) { pending.current = null; setBusy(undefined); }
    }
  }

  if (!available) return null;
  return <>
    <div className="ws-reference-controls" role="group" aria-label={t("下载待机动画", "Download idle animation")} aria-busy={!!busy}>
      <button type="button" className="ws-primary" disabled={!!busy} onClick={() => save("gif")}>
        <Icon name="download" />{busy === "gif" ? t("下载中…", "Downloading…") : t("下载 GIF", "Download GIF")}
      </button>
      <button type="button" className="tile" disabled={!!busy} onClick={() => save("png")}>
        {busy === "png" ? t("下载中…", "Downloading…") : t("下载 PNG 序列图", "Download PNG sheet")}
      </button>
    </div>
    {error && <p role="alert">{error}</p>}
  </>;
}
