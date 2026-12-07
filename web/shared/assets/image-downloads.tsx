import { useState, type FormEvent } from "react";
import type { StudioCopy } from "../copy/studio-copy";
import { StudioIcon } from "../ui/studio-icon";

const formats = { png: "PNG", webp: "WebP", jpeg: "JPEG", svg: "SVG" } as const;
type Format = keyof typeof formats | "gif";

export function ImageDownloads({ media, name, t, segmented = false, atlas = false, animatedGif = false, gifAsFormat = false,
    preferGif = false }: {
  media: string; name: string; t: StudioCopy; segmented?: boolean; atlas?: boolean; animatedGif?: boolean; gifAsFormat?: boolean;
  preferGif?: boolean;
}) {
  const [format, setFormat] = useState<Format>();
  const [background, setBackground] = useState("#ffffff");
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void save(requestedFormat);
  }

  const gifOption = animatedGif && gifAsFormat;
  const options = gifOption ? { ...formats, gif: "GIF" } : formats;
  const requestedFormat = format === "gif" && !gifOption ? "png" : format ?? (gifOption && preferGif ? "gif" : "png");

  async function save(downloadFormat: Format) {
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
      {animatedGif && !gifOption && <button type="button" className="primary" disabled={busy} onClick={() => void save("gif")}>
        <StudioIcon name="download" />{t.downloadGif}
      </button>}
      {segmented ? <fieldset className="pf-detail-format-options" disabled={busy}>
        <legend><StudioIcon name="download" />{atlas && !gifOption ? t.atlasFormat : t.format}</legend>
        <div data-gif-option={gifOption}>{Object.entries(options).map(([value, label]) => <label key={value}>
          <input type="radio" name="format" value={value} checked={requestedFormat === value} onChange={() => setFormat(value as Format)} />
          <span>{label}</span>
        </label>)}</div>
      </fieldset> : <label>{atlas ? t.atlasFormat : t.format}
        <select value={requestedFormat} disabled={busy} onChange={event => setFormat(event.target.value as Format)}>
          {Object.entries(options).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
      </label>}
      {requestedFormat === "jpeg" && <label>{t.background}<input type="color" value={background} disabled={busy} onChange={event => setBackground(event.target.value)} /></label>}
      <button type="submit" className={segmented ? "outline" : "primary"} disabled={busy}><StudioIcon name="download" />
        {busy ? t.downloading : requestedFormat === "gif" ? t.downloadGif : atlas ? t.downloadAtlas : t.download}</button>
      {failed && <p className="error" role="alert">{t.downloadError}</p>}
    </form>
  );
}
