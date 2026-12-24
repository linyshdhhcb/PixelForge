import { decode } from "fast-png";
import type { AssetSpec, EngineChoice } from "@/contracts/asset-plan";
import { DomainFailure } from "../../../errors";
import { rasterImage } from "../pixelbolt/pixelbolt";
import type { AssetEngine } from "../engine-sdk";
import { runShader, shaderBytes } from "./shader";

function eligible(spec: AssetSpec) {
  return spec.form === "still" && spec.profile === "prop" && !spec.character &&
    spec.production !== "chest" && spec.size <= 64 && spec.palette.policy === "guided";
}

export function pinShader(choice: EngineChoice | null, spec: AssetSpec, hash: string | null) {
  if (!hash || choice?.id !== "pixelbolt" || choice.visualCheck || choice.stillArt || choice.motionArt || !eligible(spec))
    return choice;
  return { ...choice, version: choice.version + "+shader.1." + hash };
}

export function shadeEngine(base: AssetEngine, hash: string): AssetEngine {
  return {
    ...base, version: base.version + "+shader.1." + hash,
    supports: spec => eligible(spec) && base.supports(spec),
    async preflight(context) {
      await shaderBytes(context.dataDir, hash);
      await base.preflight?.(context);
    },
    async generate(recipe, spec, context) {
      if (!context.dataDir || !eligible(spec)) throw new DomainFailure("validation_failed", "Unsupported shader target");
      const module = await shaderBytes(context.dataDir, hash);
      const image = await base.generate(recipe, spec, context);
      const { data, width, height, channels, depth } = decode(image.png);
      if (depth !== 8 || channels !== 4 || !(data instanceof Uint8Array))
        throw new DomainFailure("validation_failed", "Shader requires RGBA8");
      const pixels = await runShader(module, data, width, context.signal);
      const raster = rasterImage(pixels, width, height);
      return { ...image, ...raster, pivot: image.pivot, metadata: { ...image.metadata, shader: { version: 1, sha256: hash } } };
    },
  };
}
