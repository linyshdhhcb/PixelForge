import { AsyncLocalStorage } from "node:async_hooks";

// Internal test harness only. No runtime flag or request field can enable a trial.
type Trial = { samples: Uint8Array[] };
const trial = new AsyncLocalStorage<Trial>();

export function withQualityTrial<T>(samples:Uint8Array[], run:()=>T) {
  return trial.run({samples}, run);
}
export function trialActive() { return !!trial.getStore(); }
export function recordTrialFrame(image: Uint8Array) {
  const samples = trial.getStore()?.samples;
  if (samples && samples.length < 48 && image.byteLength <= 1024*1024)
    samples.push(Uint8Array.from(image));
}
