import { pixelMetrics } from "@/lib/media/pixel-metrics";
import type { AssetSpec } from "@/contracts/asset-plan";
import { decode } from "fast-png";
import { DomainFailure } from "../../errors";
import { observe } from "../../observability";
// Local luminance differences avoid comparing different cells of an atlas.
export function shadingEvidence(decoded:{width:number;height:number;channels:number;data:ArrayLike<number>},light:string){
  const {width,height,channels,data}=decoded;
  const lum=(i:number)=>channels===4&&!data[i+3]?-1:(data[i]!*3+data[i+1]!*6+data[i+2]!)/10;
  const dx=Number(light.includes("E"))-Number(light.includes("W"));
  const dy=Number(light.includes("S"))-Number(light.includes("N"));
  let edge=0,dark=0,lit=0,opposite=0;
  for(let y=0;y<height;y++)for(let x=0;x<width;x++){
    const i=(y*width+x)*channels,l=lum(i);
    if(l<0)continue;
    if(!x||!y||x===width-1||y===height-1||[1,-1,width,-width].some(k=>lum(i+k*channels)<0)){
      edge++;
      if(l<96)dark++;
    }
    if(x+dx<0||y+dy<0||x+dx>=width||y+dy>=height)continue;
    const other=lum(i+(dy*width+dx)*channels);
    if(other<0||Math.abs(other-l)<12)continue;
    if(other>l)lit++;else opposite++;
  }
  return {darkEdgeRatio:edge?dark/edge:null,lightAgreement:lit+opposite>=12?lit/(lit+opposite):null};
}
export function inspectStyle(spec: AssetSpec, image: Uint8Array) {
  const guide = spec.styleGuide;
  if (!guide) return;
  const colors = new Set(spec.palette.colors.map((hex) => parseInt(hex.slice(1), 16)));
  const decoded = decode(image);
  if (decoded.depth !== 8 || (decoded.channels !== 3 && decoded.channels !== 4))
    throw new DomainFailure("validation_failed", "Style inspection needs an RGB or RGBA raster.");
  const metrics = pixelMetrics(decoded, colors);
  const { outOfPalette, partial } = metrics;
  const shading=shadingEvidence(decoded,guide.lighting.lightFrom);
  const warnings=[
    ...(shading.lightAgreement!==null && shading.lightAgreement<.35?["lighting_direction"]:[]),
    ...(guide.outline.policy==="dark"&&!guide.exceptionRules.includes("outline_override")&&
      shading.darkEdgeRatio!==null&&shading.darkEdgeRatio<.5?["outline_contrast"]:[]),
    ...(guide.transparency==="binary"&&partial&&!guide.exceptionRules.includes("partial_alpha")?["partial_alpha"]:[]),
    ...(outOfPalette?["palette"]:[]),
  ];
  const paletteConflict = spec.palette.policy === "strict" && outOfPalette > 0;
  const invalid = paletteConflict ||
    (!guide.advisoryAlpha && guide.transparency === "binary" && partial > 0 && !guide.exceptionRules.includes("partial_alpha"));
  observe("style.inspected", {
    sha256: guide.digest,
    references: guide.references.length,
    outOfPalette, partial, visible: metrics.visible,
    version: 1,
    outcome: invalid ? "failed" : "passed",
  });
  if (invalid)
    throw new DomainFailure("validation_failed", "Visible pixels violate the frozen style.", {
      reason: paletteConflict ? "style_palette_conflict" : "style_alpha_conflict",
      outOfPalette,
      partial,
    });
  return {
    version: guide.version,
    digest: guide.digest,
    references: guide.references,
    colors: spec.palette.colors,
    policy: spec.palette.policy,
    paletteOrigin: guide.paletteOrigin,
    indices: guide.colorIndices,
    exceptions: guide.exceptionRules,
    ...metrics,
    lightFrom:guide.lighting.lightFrom,outline:guide.outline,...shading,warnings,
  };
}
