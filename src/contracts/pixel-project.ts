import type { EffectStage, TimelineStage } from "./asset-plan";

/** Maximum wire size for 16 MiB of RGBA cells plus base64, names and JSON. */
export const PIXEL_PROJECT_BYTES = 24 * 1024 * 1024;
export type PixelProjectRead = { version: number; document: string | null; effect?: EffectTrack };

export type EffectKey = { id: string; stage: TimelineStage; events: string[] };
export type EffectTrack = { labels?:Partial<Record<TimelineStage,string>>; playback: "loop" | "once"; frames: EffectKey[] };
export const MAX_EFFECT_FRAMES = 1024;

export const MAX_STAGES = 32;
export const MAX_EVENTS = 32;
export function validTitle(text:unknown):text is string {
  return typeof text==="string"&&!!text&&text===text.trim()&&text.length<=64&&!/[\u0000-\u001f\u007f]/.test(text);
}
export function stageName(names:Record<EffectStage,string>,stage:TimelineStage,label?:string){
  return label || (Object.hasOwn(names,stage)?names[stage as EffectStage]:stage);
}
export const isCustomStage=(id:string):id is `stage-${string}`=>
  /^stage-[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(id);

export function validEffectTrack(value: unknown, n: number): value is EffectTrack {
  const track = value as EffectTrack;
  if (!track || Object.keys(track).some(k=>!["frames","labels","playback"].includes(k)) || !["loop","once"].includes(track.playback) || !Array.isArray(track.frames) ||
      track.frames.length !== n || !n || n > MAX_EFFECT_FRAMES) return false;
  if(track.labels!==undefined&&(!track.labels||typeof track.labels!=="object"||Array.isArray(track.labels)))return false;
  const ids = new Set<string>(), stages = new Set<string>();
  let previous = "", events = 0;
  for (const frame of track.frames) {
    if (!frame || Object.keys(frame).length !== 3 || typeof frame.id !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(frame.id) ||
        ids.has(frame.id) || typeof frame.stage!=="string" ||
        (!["charge","release","sustain","impact","dissipate"].includes(frame.stage) &&
          !(isCustomStage(frame.stage)&&validTitle(track.labels?.[frame.stage]))) ||
        !Array.isArray(frame.events) || (events += frame.events.length) > MAX_EVENTS ||
        frame.events.some(e => !validTitle(e))) return false;
    if (previous !== frame.stage && stages.has(frame.stage)) return false;
    ids.add(frame.id); stages.add(frame.stage); previous = frame.stage;
  }
  return stages.size<=MAX_STAGES&&Object.entries(track.labels??{}).every(([id,value])=>stages.has(id)&&validTitle(value));
}
