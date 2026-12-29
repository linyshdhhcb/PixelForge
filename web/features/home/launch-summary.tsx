import { formatMessage, type Locale, uiText } from "../../shared/i18n/locale";
import { characterBudget, type CharacterPreset } from "../../../src/contracts/character-presets";
import type { VoxelRequest } from "../../../src/contracts/asset-plan";

type LaunchDetails = {
  locale: Locale;
  manual: boolean;
  voxel?: VoxelRequest;
  joint?: CharacterPreset;
  mode: "agent" | "image" | "inherit";
  requestedForm?: "still" | "clip";
};

export function launchSummary({locale,manual,voxel,joint,mode,requestedForm}: LaunchDetails) {
  const label = manual ? (uiText(locale, "先看方案", "Plan first")) : (uiText(locale, "直接生成", "Generate"));
  const usage = manual
    ? (uiText(locale, "规划可能收费，确认后再绘制", "Planning may incur charges. Confirm before drawing"))
    : (uiText(locale, "模型用量可能收费", "Model usage may incur charges"));
  let output: string;
  if (voxel) {
    output = formatMessage(uiText(locale, "1 件 3D 体素 · 网格档位 {0} · 单格 {1} px · 预计 VOX / GLB / 八向图", "1 voxel asset · Grid preset {0} · {1} px per view · Expected VOX / GLB / 8 views"), voxel.grid, voxel.cellPx);
  } else if (joint) {
    const count = characterBudget(joint).maxVariants;
    output = formatMessage(uiText(locale, "1 个角色 · {0} 组动画 · 帧数、尺寸与透明度待规划", "1 character · {0} clips · Frame count, size and transparency pending"), count);
  } else if (requestedForm === "clip") {
    output = uiText(locale, "目标 1 组逐帧动画 · 帧数、尺寸与透明度待规划", "Requesting 1 animated sprite · Frame count, size and transparency pending");
  } else if (requestedForm === "still") {
    output = uiText(locale, "目标 1 件 2D 静态精灵 · 尺寸与透明度待规划", "Requesting 1 static 2D sprite · Size and transparency pending");
  } else {
    const medium = mode === "image" ? (uiText(locale, "2D 静态位图", "2D still images"))
      : mode === "inherit" ? (uiText(locale, "沿用原方案", "Current mode")) : (uiText(locale, "2D 像素", "2D pixel art"));
    output = medium + (uiText(locale, " · 数量待规划 · 尺寸与透明度待确认", " · Count, size and transparency pending"));
  }
  const uncertainty = uiText(locale, "金额未知 · 公开范围待确认", "Price unknown · Visibility unconfirmed");
  return { label, output, cost: usage, uncertainty, usage: usage + (locale === "zh-CN" ? "，" : " · ") + uncertainty };
}
