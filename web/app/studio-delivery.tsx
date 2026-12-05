import type { ReactNode } from "react";
import { AssetPreview } from "./asset-preview";
import { CharacterMotionPicker } from "./character-motion-picker";
import type { copy } from "./prop-copy";
import type { StudioCopy } from "./studio-copy";
import { ImageDownloads } from "./studio-downloads";
import { legacyArtifact, type Job, type Slot } from "./studio-runs";
import { stageLink } from "./studio-shell";

export function StudioDelivery({ projectId, job, slots, previewId, select, hasRun, loading, picker, t, ui }: {
  projectId?: string; job: Job | null; slots: Slot[]; previewId: string | null; select: (id: string) => void;
  hasRun: boolean; loading: boolean; picker: ReactNode; t: (typeof copy)[keyof typeof copy]; ui: StudioCopy;
}) {
  const artifacts = slots.flatMap(slot => slot.artifact
    ? [{ ...slot.artifact, slotId: slot.id, name: slot.name, motion: slot.motion, effectStage: slot.effectStage }] : []);
  const selected = artifacts.find(artifact => artifact.fileId === previewId)
    ?? artifacts.find(artifact => artifact.effectStage === "sequence" || artifact.auxiliary?.some(file => file.key === "atlas")) ?? artifacts[0];
  const choices = artifacts.filter((artifact, index) => !artifact.motion ||
    artifacts.findIndex(item => item.motion?.assetKey === artifact.motion!.assetKey) === index);
  const motionKey = selected?.motion?.assetKey;
  const currentChoice = motionKey
    ? choices.find(artifact => artifact.motion?.assetKey === motionKey)?.fileId
    : selected?.fileId;
  const legacy = legacyArtifact(job);
  const result = selected ?? (legacy && { fileId: legacy.fileId, width: legacy.spec.size, height: legacy.spec.size,
    title: "title" in legacy.spec ? legacy.spec.title : t.templates[legacy.spec.template] });
  const mediaBase = `/api/v1/projects/${projectId}/media`;
  const layers = selected?.preview?.kind === "layers" ? selected.auxiliary?.find(file => file.key === "layers") : undefined;
  const effectCell = selected?.effectStage ? selected.preview?.frames[0]?.rect : undefined;
  const fileName = `pixelforge-${selected?.slotId.replaceAll(":", "-") ?? "prop"}`;

  return (
    <section className="pf-studio-panel pf-delivery" id="results" aria-labelledby="preview-title">
      <div className="pf-stage-heading"><h2 id="preview-title">{ui.steps[2]}</h2>{picker}</div>
      {result && projectId ? (
        <div className="pf-delivery-grid">
          {choices.length > 1 && <label className="pf-delivery-choice">{ui.previewAsset}
            <select value={currentChoice} onChange={event => select(event.target.value)}>
              {choices.map(artifact => <option key={artifact.slotId} value={artifact.fileId}>
                {artifact.motion ? artifact.name : artifact.title}
              </option>)}
            </select>
          </label>}
          <div className="preview">
            <div className="canvas-bar">
              <h3>{result.title}</h3>
              <span className="metrics" title={effectCell ? `${t.atlas} ${result.width} × ${result.height} px` : undefined}>
                {effectCell?.[2] ?? result.width} × {effectCell?.[3] ?? result.height} px
              </span>
            </div>
            <div className="canvas">
              <AssetPreview key={result.fileId} image={layers ? { ...layers, title: result.title } : result}
                src={`${mediaBase}/${layers?.fileId ?? result.fileId}`} preview={selected?.preview} t={t} />
            </div>
            {selected?.motion && <CharacterMotionPicker slots={slots} motion={selected.motion} select={select} t={t} />}
          </div>
          <div className="pf-studio-delivery" id="download">
            <h3>{ui.downloads}</h3>
            {selected?.preview && <p>{ui.downloadHint}</p>}
            <ImageDownloads key={result.fileId} media={`${mediaBase}/${result.fileId}`} name={fileName} t={ui} />
            <div className="downloads">
              {selected?.metadataFileId && <a className="outline"
                href={`${mediaBase}/${selected.metadataFileId}/download?format=json&name=${fileName}`}>{t.metadata}</a>}
              {selected?.auxiliary?.map(file => <a key={file.fileId} className="outline"
                href={`${mediaBase}/${file.fileId}/download?format=png&name=${fileName}-${file.key}`}>{file.key === "atlas" ? t.mapAtlas : t.mapLayers}</a>)}
            </div>
          </div>
        </div>
      ) : <div className="pf-stage-empty" id="download">
        <p role={loading ? "status" : undefined}>{loading ? ui.restoring : hasRun ? ui.previewPending : ui.noQuality}</p>
        {!loading && <a className="outline" href={hasRun ? "#run-history" : "#plan"}
          onClick={event => stageLink(event, hasRun ? "run" : "review")}>{hasRun ? ui.viewRun : ui.viewPlan}</a>}
      </div>}
    </section>
  );
}
