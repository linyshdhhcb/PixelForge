import sharp from "sharp";
import { isVoxelRampPalette } from "@/domain/production/voxel-palette";
import { runPlanner } from "@/agent/pi-session";
import type { AssetSpec } from "@/contracts/asset-plan";
import { DomainFailure } from "@/server/errors";
import type { PrepareContext } from "../engine-sdk";
import { drawSections, drawing, type Drawing } from "./sections";
import { bakeSections, inspectViews } from "./bake";

const instruction = `You are a skilled pixel artist. Invent an original richly detailed, beautifully proportioned miniature matching every feature of the brief. Write a compact Python SUBSET slice drawing program. Submit height and code (one multiline string, actual newlines and indentation, no markdown). Color is an INTEGER from 0 (FIRST hex) to palette length minus one. -1 erases. Only use the supplied indexed palette. NO quotes around indices.
Draw 32x32 HORIZONTAL cross sections BOTTOM TO TOP. x=0 left,31 right. y=0 rear,31 FRONT close to viewer. z is HEIGHT only. Define def section(z): to draw the current slice. Engine calls section(z) once at each integer z from zero (bottom) to height-1 (top). Set height between 12 and maxHeight. Do not call section yourself. No layer() or with statement. Only define functions and constants.
Only these drawing functions on current plane:
px(x,y,3) paints one pixel color index 3. row(x,y,[2,3,4,3]) paints a pattern of color indices along x right.
fill(x,y,w,h,3,b) paints rect starting at x,y size w along x h along y with optional b corner chamfer default 0.
oval(x,y,w,h,3) fills ellipse in same bounding box.
get(x,y) reads integer index. Clipping to canvas. Later ink replaces earlier.
Use Python def to define your OWN section functions, expressions, if/elif, for range loops, return, continue, lists of per-height profile widths, patterns, tuples, indexing, modulo, arithmetic, abs min max int round len enumerate sqrt sin cos. No imports, classes, attributes, list comprehensions, while, keyword arguments or mutation of arrays. Use integer coordinates. Define helpers BEFORE section. Use your creative freedom! Build original irregular profiles with loops and custom functions; avoid simple stacked geometric slabs. Vary hue and value in small clusters; highlight rims, shade contact areas. Draw focal accents LAST on EXPOSED FRONT (+y) edge; use complementary side and rear designs. Make subject upright, centered around x=15 y=15 and face-connected. Inspect proportions and budget height by feature in advance. No text, no unrelated scenery. Use 30-55 short lines, compact.  Give each iconic feature enough screen space. Use small inset strokes and repeating motifs and vary BOTH depth and width as needed. Avoid drawing a vertical feature in the horizontal plane. No markdown. Do NOT define layer, px, row, get, fill or oval, these are built in. Do not use :=. Every layer MUST contain some pixels. Call submit_sections with height and code only. No global declarations, mutation, slicing methods, augmented list updates or builtins beyond those listed.`;

// Compare what is visible, not colors buried in the interior of a solid.
export async function reviewAtlas(atlas: Uint8Array, palette: string[], slices: string) {
  const symbols = "0123456789AB";
  const colors = new Map(palette.map((hex,index)=>[parseInt(hex.slice(1),16),index]));
  const pixels = await sharp(atlas).resize(8*24,24,{kernel:"nearest"}).ensureAlpha().raw().toBuffer();
  const seen = new Set<number>();
  const maps = Array.from({length:8},(_,frame)=>{
    const rows = [];
    for(let y=0;y<24;y++){
      let row = "";
      for(let x=0;x<24;x++){
        const pos = 4*((y*8+frame)*24+x);
        if(!pixels[pos+3]) { row+="."; continue; }
        const index=colors.get(pixels.readUIntBE(pos,3))!;
        seen.add(index);
        row+=symbols[index];
      }
      rows.push(row);
    }
    return frame*45+"°\n"+rows.join("\n");
  });
  const cells=Buffer.from(slices,"base64"), front=[];
  for(let z=cells.length/1024-1;z>=0;z--){
    let row="";
    for(let x=0;x<32;x++){
      let color=0;
      for(let y=31;y>=0 && !color;y--) color=cells[z*1024+y*32+x]!;
      row+=color ? symbols[color-1] : ".";
    }
    front.push(row);
  }
  return {score:seen.size, feedback:[
    "Check proportions and surface details. Keep successful features. Expose contrasting details on the actual outer edge.",
    "Palette indices 0 through 9, A=10, B=11, dot=empty. Unlit front from top to bottom:",
    front.join("\n"), "Rendered palette maps from front in 45 degree steps:", ...maps,
  ].join("\n")};
}

export async function designSections(spec:AssetSpec,context:PrepareContext) {
  const grid=spec.voxel!.grid, palette=spec.palette.colors, size=spec.size as 64|128;
  const accepted=new Map<Drawing,Awaited<ReturnType<typeof drawSections>>["recipe"]>();
  const result=await runPlanner({
    dataDir:context.dataDir,execution:context.execution,signal:context.signal,
    instruction:instruction+(isVoxelRampPalette(palette)
      ? "\nMaterial ramps are shadow/base/light indices 1/2/3, 4/5/6, 7/8/9. Use base colors on broad surfaces. Ink 0, accent 10, glints 11. Use all three values of each visible material on exposed edges."
      : ""),toolName:"submit_sections",description:"Draw horizontal slices from bottom to top.",
    schema:drawing,maxOutputTokens:6000,draftLimit:2,
    context:{name:spec.name,brief:spec.description,style:spec.styleGuide?.rules,
      maxHeight:Math.min(grid,40),palette:palette.map((hex,index)=>({index,hex}))},
    async reviewDraft(value){
      try {
        const model=await drawSections(value,grid,palette,context.signal);
        if(model.components!==1) return {rejected:true,reason:"voxel_detached",
          feedback:"Found "+model.components+" separate pieces. Sample xyz and cell counts "+JSON.stringify("detached" in model ? model.detached : [])+". Join each by a shared face, overlap adjacent layers and remove floating pixels."};
        const outline=spec.styleGuide?.outline;
        if(outline && (outline.policy==="none" || !outline.widthPx)) model.recipe.outline=false;
        const views=await bakeSections(model.recipe,size,context.signal);
        await inspectViews(views,palette,size,context.signal);
        const review=await reviewAtlas(views.atlas,palette,model.recipe.slices!);
        accepted.set(value,model.recipe);
        return {...review,previewPng:views.atlas};
      } catch(error){
        context.signal.throwIfAborted();
        if(error instanceof DomainFailure && error.code==="internal") throw error;
        return {rejected:true,reason:"invalid_sections",feedback:"Correct the drawing. "+(error instanceof Error?error.message.slice(0,160):"Invalid program")};
      }
    }
  });
  const recipe=accepted.get(result.value);
  if(!recipe) throw new DomainFailure("validation_failed","No validated slice drawing");
  return recipe;
}
