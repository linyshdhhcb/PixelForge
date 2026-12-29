import { PixelForgeWait } from "./pixel-forge";
import { artwork } from "../workspace-ui";

export function CreationStage({ live = false, label }: { live?: boolean; label: string }) {
  if (live) return <div className="cr-stage" data-live="true" style={{alignItems:"center"}}><PixelForgeWait label={label}/></div>;
  return <div className="cr-stage" data-live={live}>
    <img className="cr-guide" src={artwork + "agent-workspace.webp"} width={280} height={280} alt="" />
    <span role="status">{label}</span>
  </div>;
}
