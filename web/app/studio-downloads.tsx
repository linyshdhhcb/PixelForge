import { useState, type FormEvent } from "react";
import type { StudioCopy } from "./studio-copy";
import { StudioIcon } from "./studio-shell";

const formats = { png: "PNG", webp: "WebP", jpeg: "JPEG", svg: "SVG" } as const;
type Format = keyof typeof formats;

export function ImageDownloads({ media, name, t, segmented = false, atlas = false, animatedGif = false }: {
  media: string; name: string; t: StudioCopy; segmented?: boolean; atlas?: boolean; animatedGif?: boolean;
}) {
  const [format, setFormat] = useState<Format>("png");
  const [background, setBackground] = useState("#ffffff");
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void save(format);
  }

  async function save(downloadFormat: Format | "gif") {
    setBusy(true);
    setFailed(false);
    try {
      const params = new URLSearchParams({ format: downloadFormat, name, background: background.slice(1) });
      const response = await fetch(`${media}/download?${params}`);
      if (!response.ok) throw new Error("download");
      const objectUrl = URL.createObjectURL(await response.blob());
      const link = document.createElement("a");
      link.href = objectUrl;
      link.download = `${name}.${downloadFormat === "jpeg" ? "jpg" : downloadFormat}`;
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
    <form className={segmented ? "pf-studio-formats pf-detail-formats" : "pf-studio-formats"} onSubmit={submit} aria-busy={busy}>
      {animatedGif && <button type="button" className="primary" disabled={busy} onClick={() => void save("gif")}>
        <StudioIcon name="download" />{t.downloadGif}
      </button>}
      {segmented ? <fieldset className="pf-detail-format-options" disabled={busy}>
        <legend><StudioIcon name="download" />{atlas ? t.atlasFormat : t.format}</legend>
        <div>{(Object.keys(formats) as Format[]).map(value => <label key={value}>
          <input type="radio" name="format" checked={format === value} onChange={() => setFormat(value)} />
          <span>{formats[value]}</span>
        </label>)}</div>
      </fieldset> : <label>{atlas ? t.atlasFormat : t.format}
        <select value={format} disabled={busy} onChange={event => setFormat(event.target.value as Format)}>
          {(Object.keys(formats) as Format[]).map(value => <option key={value} value={value}>{formats[value]}</option>)}
        </select>
      </label>}
      {format === "jpeg" && <label>{t.background}<input type="color" value={background} disabled={busy} onChange={event => setBackground(event.target.value)} /></label>}
      <button type="submit" className={segmented ? "outline" : "primary"} disabled={busy}><StudioIcon name="download" />
        {busy ? t.downloading : atlas ? t.downloadAtlas : t.download}</button>
      {failed && <p className="error" role="alert">{t.downloadError}</p>}
    </form>
  );
}
