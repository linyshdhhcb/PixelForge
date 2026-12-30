import type { PixelEnginePreference, VoxelRequest } from "../../../src/contracts/asset-plan";
import { characterPresets, type CharacterPreset } from "../../../src/contracts/character-presets";

// The local new-project form belongs to this tab. Never persist provider settings,
// capability probes, a project ID or a submission receipt alongside the brief.
const key = "pixelforge:new-project:draft:v1";
const legacyKey = "pixelforge:new-project:brief";
const maxLength = 3 * 1024 * 1024; // Bound JSON parsing by the launch request limit.

export type HomeDraft = {
  prompt: string;
  voxelChoice?: VoxelRequest;
  engineOverride?: PixelEnginePreference;
  production?: "agent" | "image";
  planFirst: boolean;
  joint: CharacterPreset | "";
  regular: boolean;
};

function record(value: unknown, fields: string[]): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value)
    && Object.keys(value).every(name => fields.includes(name));
}

function valid(value: unknown): value is HomeDraft {
  if (!record(value, ["prompt", "voxelChoice", "engineOverride", "production", "planFirst", "joint", "regular"])) return false;
  const { prompt, voxelChoice, engineOverride, production, planFirst, joint, regular } = value;
  if (typeof prompt !== "string" || prompt.length > maxLength || typeof planFirst !== "boolean" || typeof regular !== "boolean") return false;
  if (engineOverride !== undefined && engineOverride !== "pixelbolt" && engineOverride !== "aseprite" && engineOverride !== "auto") return false;
  if (production !== undefined && production !== "agent" && production !== "image") return false;
  if (joint !== "" && (typeof joint !== "string" || !Object.hasOwn(characterPresets, joint) || planFirst || production === "image")) return false;
  return voxelChoice === undefined || (
    !joint && production !== "image" && record(voxelChoice, ["grid", "cellPx"])
    && (voxelChoice.grid === 32 || voxelChoice.grid === 48)
    && (voxelChoice.cellPx === 64 || voxelChoice.cellPx === 128)
  );
}

export function readHomeDraft(): HomeDraft | null {
  try {
    const raw = sessionStorage.getItem(key);
    if (raw === null) {
      const prompt = sessionStorage.getItem(legacyKey);
      return prompt && prompt.length <= maxLength ? { prompt, planFirst: false, joint: "", regular: false } : null;
    }
    if (raw.length > maxLength) return null;
    const draft: unknown = JSON.parse(raw);
    // Discard the whole invalid record. Restoring text alone could change the
    // output type or turn a manual review into an automatic generation.
    return valid(draft) ? draft : null;
  } catch {
    return null;
  }
}

export function saveHomeDraft(draft: HomeDraft): boolean {
  if (!valid(draft)) return false;
  try {
    if (draft.prompt || draft.planFirst || draft.joint || draft.voxelChoice || draft.engineOverride || draft.production) {
      const raw = JSON.stringify(draft);
      if (raw.length > maxLength) return false;
      sessionStorage.setItem(key, raw);
    } else {
      sessionStorage.removeItem(key);
    }
    sessionStorage.removeItem(legacyKey);
    return true;
  } catch {
    return false;
  }
}

export function clearHomeDraft(): void {
  try {
    sessionStorage.removeItem(legacyKey);
    sessionStorage.removeItem(key);
  } catch {
    // A successful launch must still navigate when the browser blocks storage.
  }
}
