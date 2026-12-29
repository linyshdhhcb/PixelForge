import { characterBudget, type CharacterPreset } from "../../../src/contracts/character-presets";
import type { VoxelRequest } from "../../../src/contracts/asset-plan";

type LaunchDetails = {
  zh: boolean;
  manual: boolean;
  voxel?: VoxelRequest;
  joint?: CharacterPreset;
  mode: "agent" | "image" | "inherit";
  requestedForm?: "still" | "clip";
};

export function launchSummary({zh,manual,voxel,joint,mode,requestedForm}: LaunchDetails) {
  const label = manual ? (zh ? "先看方案" : "Plan first") : (zh ? "直接生成" : "Generate");
  const usage = manual
    ? (zh ? "规划可能收费，确认后再绘制" : "Planning may incur charges. Confirm before drawing")
    : (zh ? "模型用量可能收费" : "Model usage may incur charges");
  let output: string;
  if (voxel) {
    output = zh ? `1 件 3D 体素 · 网格档位 ${voxel.grid} · 单格 ${voxel.cellPx} px · 预计 VOX / GLB / 八向图`
      : `1 voxel asset · Grid preset ${voxel.grid} · ${voxel.cellPx} px per view · Expected VOX / GLB / 8 views`;
  } else if (joint) {
    const count = characterBudget(joint).maxVariants;
    output = zh ? `1 个角色 · ${count} 组动画 · 帧数、尺寸与透明度待规划`
      : `1 character · ${count} clips · Frame count, size and transparency pending`;
  } else if (requestedForm === "clip") {
    output = zh ? "目标 1 组逐帧动画 · 帧数、尺寸与透明度待规划"
      : "Requesting 1 animated sprite · Frame count, size and transparency pending";
  } else if (requestedForm === "still") {
    output = zh ? "目标 1 件 2D 静态精灵 · 尺寸与透明度待规划"
      : "Requesting 1 static 2D sprite · Size and transparency pending";
  } else {
    const medium = mode === "image" ? (zh ? "2D 静态位图" : "2D still images")
      : mode === "inherit" ? (zh ? "沿用原方案" : "Current mode") : (zh ? "2D 像素" : "2D pixel art");
    output = medium + (zh ? " · 数量待规划 · 尺寸与透明度待确认" : " · Count, size and transparency pending");
  }
  const uncertainty = zh ? "金额未知 · 公开范围待确认" : "Price unknown · Visibility unconfirmed";
  return { label, output, cost: usage, uncertainty, usage: usage + (zh ? "，" : " · ") + uncertainty };
}
