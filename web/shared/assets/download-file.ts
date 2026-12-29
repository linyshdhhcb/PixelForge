import { online, sampleDownload } from "../../shared/demo";

export class DownloadError extends Error {
  constructor(readonly status: number) {
    super("download");
  }
}

export function downloadIssue(error: unknown, t: (cn: string, en: string) => string) {
  if (!(error instanceof DownloadError)) return;
  if (error.status === 401 || error.status === 403) {
    return t("没有下载权限，请确认项目访问权限后重试。", "Check your project access before downloading again.");
  }
  if (error.status === 404 || error.status === 410) {
    return t("文件已不可用，请刷新项目并重新选择版本。", "File unavailable. Refresh the project and select a revision again.");
  }
}

export async function downloadFile(url: string, filename: string, signal?: AbortSignal) {
  const response = online ? await sampleDownload(url) : await fetch(url, { signal });
  if (!response.ok) throw new DownloadError(response.status);
  const blob = await response.blob();
  signal?.throwIfAborted();
  if (!blob.size) throw new Error("download");
  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = objectUrl;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
}
