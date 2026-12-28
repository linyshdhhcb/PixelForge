import { online, sampleDownload } from "../../shared/demo";
export async function downloadFile(url: string, filename: string, signal?: AbortSignal) {
  const response = online ? await sampleDownload(url) : await fetch(url, { signal });
  if (!response.ok) throw new Error("download");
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
