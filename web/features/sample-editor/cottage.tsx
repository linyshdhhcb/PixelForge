"use client";
import { translator, type Locale } from "../../shared/i18n/locale";

import { useState } from "react";
import { CottagePreview } from "../../shared/assets/voxel-preview";
import { WorkspaceIcon as Icon } from "../../shared/ui/workspace-icon";
import "./cottage.css";

export function Cottage({ locale }: { locale: Locale }) {
  const [atlas, setAtlas] = useState<string>();
  const t = translator(locale);
  const png = t("下载八向图 PNG", "Download 8-view PNG");

  return <div className="pf-sample-cottage">
    <CottagePreview locale={locale} onAtlasReady={setAtlas} />
    <div className="pf-cottage-guide">
      <div>
        <h3>{t("青瓦小屋", "Teal-roof cottage")}</h3>
        <p>{t("静态体素 · 八向图每格 128 × 128 px", "Static voxel · 128 × 128 px per view")}</p>
      </div>
      <div className="pf-cottage-instructions">
        <h4>{t("转动小屋", "Turn the cottage")}</h4>
        <p>{t("左右滑动或按左右方向键，每次转动 45°。按 Home 键重置视角。",
          "Swipe or use the left and right arrow keys to turn 45° at a time. Press Home to reset.")}</p>
        <p>{t("选择「3D 模型」加载 GLB，拖动旋转，双指或滚轮缩放。",
          "Select 3D model to load the GLB. Drag to rotate, pinch or scroll to zoom.")}</p>
      </div>
      <p className="pf-cottage-touch">{t("左右滑动换方向，切到「3D 模型」可旋转和缩放。",
        "Swipe to turn. Select 3D model to rotate and zoom.")}</p>
      <div className="pf-cottage-files">
        {atlas
          ? <a href={atlas} download="cottage.png"><Icon name="download" />{png}</a>
          : <button type="button" disabled><Icon name="download" />{png}</button>}
        <a href="/samples/cottage.zip" download="cottage.zip" className="pf-sample-primary">
          <Icon name="download" />{t("下载模型 ZIP", "Download model ZIP")}
        </a>
        <small>{t("含 GLB、VOX、配方、八向图和切片", "Includes GLB, VOX, recipe, views and slices")}</small>
      </div>
    </div>
  </div>;
}
