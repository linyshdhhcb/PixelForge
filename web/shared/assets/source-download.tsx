import { useState } from "react";
import type { StudioCopy } from "../copy/studio-copy";
import { StudioIcon } from "../ui/studio-icon";
import { downloadFile } from "./download-file";

export function SourceDownload({ media, revisionId, label, t }: {
  media: string; revisionId: string; label: string; t: StudioCopy;
}) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  async function save() {
    setBusy(true);
    setFailed(false);
    try {
      const params = new URLSearchParams({ format: "aseprite", name: revisionId });
      await downloadFile(`${media}/download?${params}`, `${revisionId}.aseprite`);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  return <>
    <button type="button" className="outline" disabled={busy} onClick={() => void save()}>
      <StudioIcon name="download" />{busy ? t.downloading : label}
    </button>
    {failed && <p className="error" role="alert">{t.downloadError}</p>}
  </>;
}
