import type { ReactNode } from "react";
import type { AssetProfileId, SlotOutput } from "../../../src/contracts/asset-plan";
import type { QualityReport } from "../../../src/contracts/library-view";
import { StudioIcon } from "../../shared/ui/studio-icon";

export const profileIcons: Record<AssetProfileId, string> = {
  prop: "sparkle", character: "person", environment: "tree", tile: "grid",
  effect: "bolt", ui: "layers", map: "map", other: "folder",
};

export function DetailPanel({ title, icon, id, children }: { title: string; icon: string; id?: string; children: ReactNode }) {
  return <section className="pf-detail-panel" aria-labelledby={id}>
    <h2 id={id}><StudioIcon name={icon} />{title}</h2>
    <div className="pf-detail-body">{children}</div>
  </section>;
}

export function AssetThumb({ src, icon, art }: { src?: string; icon: string; art?: Pick<SlotOutput, "width" | "height" | "preview"> }) {
  const frame = art?.preview?.kind === "animation" ? art.preview.frames[0] : undefined;
  const [left, top, width, height] = frame?.rect ?? [0, 0, 0, 0];
  const scale = frame ? 34 / Math.max(width, height) : 1;
  return <span className="pf-detail-thumb" aria-hidden="true">
    {src && art && frame ? <span className="pf-detail-thumb-frame" style={{ width: width * scale, height: height * scale }}>
      <img alt="" src={src} loading="lazy" style={{ width: art.width * scale, height: art.height * scale,
        insetInlineStart: -left * scale, top: -top * scale }} />
    </span> : src ? <img alt="" src={src} width={48} height={48} loading="lazy" /> : <StudioIcon name={icon} />}
  </span>;
}

export type Inspection = { report?: QualityReport; failed?: boolean };
export type RunRef = { jobId: string; statusUrl: string };
