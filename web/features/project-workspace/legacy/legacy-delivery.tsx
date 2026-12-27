import { useState, type ReactNode } from "react";
import { AssetPreview } from "../../../shared/assets/asset-preview";
import { CharacterMotionPicker } from "./character-motion-picker";
import type { copy } from "../../../shared/copy/prop-copy";
import type { StudioCopy } from "../../../shared/copy/studio-copy";
import { ImageDownloads } from "../../../shared/assets/image-downloads";
import { VoxelDelivery } from "../../../shared/assets/voxel-delivery";
import { legacyArtifact } from "./legacy-run-panel";
import type { Job, Slot } from "../production/run-types";
import { AssetThumb, DetailPanel, profileIcons, type Inspection } from "../asset-detail";
import { StudioIcon } from "../../../shared/ui/studio-icon";
import { stageLink } from "./stage-navigation";

export function StudioDelivery({ projectId, job, slots, previewId, select, hasRun, loading, picker, quality, t, ui }: {
  projectId: string; job: Job | null; slots: Slot[]; previewId: string | null; select: (id: string) => void;
  hasRun: boolean; loading: boolean; picker: ReactNode; quality: Inspection; t: (typeof copy)[keyof typeof copy]; ui: StudioCopy;
}) {
  const [filter, setFilter] = useState<string>("all");
  const blocked = new Set(quality.report?.findings.filter(issue => issue.severity === "blocking").map(issue => issue.slotId));
  const artifacts = slots.flatMap(slot => slot.artifact && !blocked.has(slot.id)
    ? [{ ...slot.artifact, slotId: slot.id, name: slot.name, motion: slot.motion, effectStage: slot.effectStage,
      profile: slot.profile, direction: slot.direction, action: slot.action, label: slot.label }] : []);
  const selected = artifacts.find(artifact => artifact.fileId === previewId)
    ?? artifacts.find(artifact => artifact.effectStage === "sequence" || artifact.auxiliary?.some(file => file.key === "atlas")) ?? artifacts[0];
  const choices = artifacts.filter((artifact, index) => !artifact.motion ||
    artifacts.findIndex(item => item.motion?.assetKey === artifact.motion!.assetKey) === index);
  const profiles = [...new Set(choices.flatMap(artifact => artifact.profile ? [artifact.profile] : []))];
  const visible = choices.filter(artifact => filter === "all" || artifact.profile === filter);
  const currentChoice = selected?.motion
    ? choices.find(artifact => artifact.motion?.assetKey === selected.motion!.assetKey)?.fileId
    : selected?.fileId;
  const legacy = legacyArtifact(job);
  const result = selected ?? (legacy && { fileId: legacy.fileId, width: legacy.spec.size, height: legacy.spec.size,
    title: "title" in legacy.spec ? legacy.spec.title : t.templates[legacy.spec.template] });
  const mediaBase = `/api/v1/projects/${projectId}/media`;
  const layers = selected?.preview?.kind === "layers" ? selected.auxiliary?.find(file => file.key === "layers") : undefined;
  const animation = selected?.preview?.kind === "animation" ? selected.preview : null;
  const frames = animation?.frames ?? [];
  const duration = frames.reduce((sum, item) => sum + (item.durationMs ?? 100), 0);
  const frame = frames[0]?.rect;
  const frameSize = frame && frames.every(item => item.rect[2] === frame[2] && item.rect[3] === frame[3]) ? frame : undefined;
  const fileName = `pixelforge-${selected?.slotId.replaceAll(":", "-") ?? "prop"}`;
  const pickedAction = selected?.motion?.action ?? selected?.action;
  const pickedDirection = selected?.motion?.direction ?? selected?.direction;
  const report = quality.report?.slots.find(slot => slot.id === selected?.slotId);
  const warnings = quality.report?.findings.filter(issue => issue.slotId === selected?.slotId && issue.severity === "warning").length ?? 0;

  return <div className="pf-detail-grid" id="results">
    <DetailPanel title={ui.projectAssets} icon="layers" id="delivery-assets-title">
      {picker}
      {profiles.length > 1 && <div className="pf-detail-filters" role="group" aria-label={t.scope}>
        <button type="button" className="outline" aria-pressed={filter === "all"} onClick={() => setFilter("all")}>{ui.all}</button>
        {profiles.map(profile => <button type="button" className="outline" key={profile} aria-pressed={filter === profile}
          onClick={() => setFilter(profile)}>{t.profiles[profile]}</button>)}
      </div>}
      {visible.length ? <ul className="pf-detail-list">{visible.map(artifact =>
        <li key={artifact.slotId}><button className="pf-detail-row pf-detail-pick" type="button"
          data-selected={currentChoice === artifact.fileId} aria-pressed={currentChoice === artifact.fileId} onClick={() => select(artifact.fileId)}>
          <AssetThumb src={`${mediaBase}/${artifact.fileId}`} art={artifact} icon={profileIcons[artifact.profile ?? "other"]} />
          <span className="pf-detail-row-text"><strong>{artifact.motion ? artifact.name : artifact.title}</strong>
            {artifact.profile && <small>{t.profiles[artifact.profile]}</small>}</span>
          <StudioIcon name="chevron-right" />
        </button></li>
      )}</ul> : <p className="pf-detail-muted">{choices.length ? ui.noMatchingAssets : loading ? ui.restoring : ui.previewPending}</p>}
    </DetailPanel>
    <DetailPanel title={t.preview} icon="image" id="preview-title">
      {result ? <>
        {selected?.modelFiles ? <VoxelDelivery mode="preview" artifact={selected} projectId={projectId} />
          : <AssetPreview key={result.fileId} image={layers ? { ...layers, title: result.title } : result}
            src={`${mediaBase}/${layers?.fileId ?? result.fileId}`} preview={selected?.preview} t={t} studio={ui} />}
        {selected?.motion && <CharacterMotionPicker slots={slots.filter(slot => !blocked.has(slot.id))}
          motion={selected.motion} select={select} t={t} />}
      </> : <div className="pf-detail-empty-preview" role={loading ? "status" : undefined}>
        <StudioIcon name="image" /><p>{loading ? ui.restoring : hasRun ? ui.previewPending : ui.noQuality}</p>
        {!loading && <a className="outline" href={hasRun ? "#run-history" : "#plan"}
          onClick={event => stageLink(event, hasRun ? "run" : "review")}>{hasRun ? ui.viewRun : ui.viewPlan}</a>}
      </div>}
    </DetailPanel>
    <DetailPanel title={ui.assetDetails} icon="info" id="delivery-detail-title">
      {result ? <>
        <div className="pf-detail-item-title"><AssetThumb src={`${mediaBase}/${result.fileId}`} art={selected} icon="image" />
          <div><h3>{selected?.name || result.title}</h3>{selected?.label && <p>{selected.label}</p>}</div>
        </div>
        <dl className="pf-detail-facts">
          {selected?.profile && <div><dt>{ui.assetType}</dt><dd>{t.profiles[selected.profile]}</dd></div>}
          <div><dt>{frameSize ? ui.frameSize : ui.canvasSize}</dt><dd>{frameSize?.[2] ?? result.width} × {frameSize?.[3] ?? result.height} px</dd></div>
          {frameSize && (frameSize[2] !== result.width || frameSize[3] !== result.height) &&
            <div><dt>{ui.atlasSize}</dt><dd>{result.width} × {result.height} px</dd></div>}
          {pickedAction && <div><dt>{t.action}</dt><dd>{t.actions[pickedAction as keyof typeof t.actions] ?? pickedAction}</dd></div>}
          {pickedDirection && <div><dt>{t.direction}</dt><dd>{t.directions[pickedDirection as keyof typeof t.directions] ?? pickedDirection}</dd></div>}
          {animation && <>
            <div><dt>{ui.frameCount}</dt><dd>{frames.length}</dd></div>
            <div><dt>{ui.duration}</dt><dd>{new Intl.NumberFormat(ui.locale).format(duration)} ms</dd></div>
            <div><dt>{ui.playback}</dt><dd>{animation.playback === "once" ? t.once : t.loop}</dd></div>
          </>}
          {!animation && selected?.preview && <div>
            <dt>{selected.preview.kind === "tiles" ? t.tile : t.layer}</dt><dd>{selected.preview.frames.length}</dd>
          </div>}
        </dl>
        <div className="pf-detail-divider"><h3><StudioIcon name="shield" />{ui.quality}</h3>
          <p data-tone={report?.state === "passed" && !warnings ? "good" : warnings ? "warning" : "neutral"}>
            <StudioIcon name={warnings ? "alert" : "check"} />{warnings ? ui.qualityWarning : report?.state === "passed" ? ui.qualityPassed : ui.availableOutput}
          </p>
        </div>
        <div className="pf-detail-divider" id="download">
          {selected?.modelFiles ? <VoxelDelivery mode="downloads" artifact={selected} projectId={projectId} /> : <>
          <ImageDownloads key={result.fileId} media={`${mediaBase}/${result.fileId}`} name={fileName} t={ui} segmented
            atlas={Boolean(animation)} animatedGif={frames.length > 1 && Boolean(selected?.metadataFileId)} />
          <div className="downloads">
            {selected?.metadataFileId && <a className="outline"
              href={`${mediaBase}/${selected.metadataFileId}/download?format=json&name=${fileName}`}>
              {animation ? ui.downloadAnimationData : t.metadata}</a>}
            {selected?.auxiliary?.map(file => <a key={file.fileId} className="outline"
              href={`${mediaBase}/${file.fileId}/download?format=png&name=${fileName}-${file.key}`}>{file.key === "atlas" ? t.mapAtlas : t.mapLayers}</a>)}
          </div>
          </>}
        </div>
      </> : <p className="pf-detail-muted" id="download">{ui.noQuality}</p>}
    </DetailPanel>
  </div>;
}
