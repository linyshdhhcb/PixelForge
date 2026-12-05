import { useState, type FormEvent } from "react";
import type { StudioCopy } from "./studio-copy";
import { StudioIcon } from "./studio-shell";

const formats = { png: "PNG", webp: "WebP", jpeg: "JPEG", svg: "SVG" } as const;
type Format = keyof typeof formats;

export function ImageDownloads({ media, name, t }: { media: string; name: string; t: StudioCopy }) {
  const [format, setFormat] = useState<Format>("png");
  const [background, setBackground] = useState("#ffffff");
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setFailed(false);
    try {
      const params = new URLSearchParams({ format, name, background: background.slice(1) });
      const response = await fetch(`${media}/download?${params}`);
      if (!response.ok) throw new Error("download");
      const objectUrl = URL.createObjectURL(await response.blob());
      const link = document.createElement("a");
      link.href = objectUrl;
      link.download = `${name}.${format === "jpeg" ? "jpg" : format}`;
      document.body.append(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="pf-studio-formats" onSubmit={event => { void save(event); }}>
      <label>{t.format}
        <select value={format} disabled={busy} onChange={event => setFormat(event.target.value as Format)}>
          {(Object.keys(formats) as Format[]).map(value => <option key={value} value={value}>{formats[value]}</option>)}
        </select>
      </label>
      {format === "jpeg" && <label>{t.background}<input type="color" value={background} disabled={busy} onChange={event => setBackground(event.target.value)} /></label>}
      <button type="submit" className="primary" disabled={busy}><StudioIcon name="download" />{busy ? t.downloading : t.download}</button>
      {failed && <p className="error" role="alert">{t.downloadError}</p>}
    </form>
  );
}
