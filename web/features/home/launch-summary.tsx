import { characterBudget, type CharacterPreset } from "../../../src/contracts/character-presets";
import type { VoxelRequest } from "../../../src/contracts/asset-plan";

type LaunchDetails = {
  zh: boolean;
  manual: boolean;
  voxel?: VoxelRequest;
  joint?: CharacterPreset;
  mode: "agent" | "image" | "inherit";
};

export function launchSummary({zh,manual,voxel,joint,mode}: LaunchDetails) {
  const label = manual ? (zh ? "先看方案" : "Plan first") : (zh ? "直接生成" : "Generate");
  const usage = manual
    ? (zh ? "规划可能收费，确认后再绘制" : "Planning may cost money. Confirm before drawing.")
    : (zh ? "模型用量可能收费" : "Model usage may incur charges");
  let output: string;
  if (voxel) {
    output = zh ? "1 件 3D 体素 · VOX / GLB / 八向图" : "1 voxel asset · VOX / GLB / 8 views";
  } else if (joint) {
    const count = characterBudget(joint).maxVariants;
    output = zh ? `1 个角色 · ${count} 组动画` : `1 character · ${count} clips`;
  } else {
    const medium = mode === "image" ? (zh ? "2D 静态位图" : "2D still images")
      : mode === "inherit" ? (zh ? "沿用原方案" : "Current mode") : (zh ? "2D 像素" : "2D pixel art");
    output = medium + (zh ? " · 数量待规划" : " · Count pending planning");
  }
  return { label, output, usage:usage+(zh ? "，金额未知" : " · Price unknown") };
}
