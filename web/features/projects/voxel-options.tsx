import { useEffect, useState } from "react";
import type { AssetSpec, VoxelRequest } from "../../../src/contracts/asset-plan";
import { api } from "../../shared/api-client";
import { online } from "../../shared/demo";
import { WorkspaceIcon } from "../../shared/ui/workspace-icon";
import styles from "./voxel-options.module.css";

export const voxelCopy = {
  "zh-CN": {
    format: "素材类型", flat: "2D 像素", model: "3D 体素", grid: "体素网格", cell: "单格尺寸",
    hint: "Agent 逐层绘制二维切片，堆叠生成一件静态素材，包含切片 PNG、VOX、GLB 和八向图集。修订和重试可能增加用量。",
    placeholder: "例如，木制宝箱，拱形箱盖、黄铜锁、背面双铰链…",
    error: "请描述一件静态素材，去掉动画和批量清单。",
  },
  en: {
    format: "Asset type", flat: "2D pixel art", model: "3D voxel", grid: "Voxel grid", cell: "Frame size",
    hint: "The agent stacks 2D slices into one static asset. Includes PNG slices, VOX, GLB and an eight-view sprite sheet. Revisions and retries may increase usage.",
    placeholder: "For example, an oak chest with an arched lid, brass lock and two rear hinges…",
    error: "Describe one static asset. Remove animation and asset lists.",
  },
};

export function voxelFromSpec(spec?: AssetSpec): VoxelRequest | undefined {
  if (spec?.voxel && (spec.size === 64 || spec.size === 128)) return { grid: spec.voxel.grid, cellPx: spec.size };
}

export function useVoxelAvailability(localTools: boolean) {
  const enabled = localTools && !online;
  const [available, setAvailable] = useState(false);
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    void api<{ voxel: boolean }>("/api/v1/generation/capabilities", { signal: controller.signal })
      .then(result => { if (!controller.signal.aborted) setAvailable(result.voxel === true); })
      .catch(() => { if (!controller.signal.aborted) setAvailable(false); });
    return () => controller.abort();
  }, [enabled]);
  return enabled && available;
}

export function VoxelOptions({ locale, value, onChange, disabled }: {
  locale: keyof typeof voxelCopy;
  value?: VoxelRequest;
  onChange: (value: VoxelRequest | undefined) => void;
  disabled: boolean;
}) {
  const t = voxelCopy[locale];
  return <div className={styles.options}>
    <div className={styles.modes} role="radiogroup" aria-label={t.format}>
      <label>
        <input type="radio" name="assetType" value="2d" checked={!value} disabled={disabled} onChange={() => onChange(undefined)} />
        <span><WorkspaceIcon name="layers" />{t.flat}</span>
      </label>
      <label>
        <input type="radio" name="assetType" value="voxel" checked={!!value} disabled={disabled}
          onChange={() => onChange({ grid: 32, cellPx: 64 })} />
        <span><WorkspaceIcon name="package" />{t.model}</span>
      </label>
    </div>
    {value && <>
      <div className={styles.sizes}>
        <label>{t.grid}
          <select name="voxelGrid" value={value.grid} disabled={disabled}
            onChange={event => onChange({ ...value, grid: event.target.value === "48" ? 48 : 32 })}>
            <option value={32}>32³</option><option value={48}>48³</option>
          </select>
        </label>
        <label>{t.cell}
          <select name="voxelCellPx" value={value.cellPx} disabled={disabled}
            onChange={event => onChange({ ...value, cellPx: event.target.value === "128" ? 128 : 64 })}>
            <option value={64}>64 px</option><option value={128}>128 px</option>
          </select>
        </label>
      </div>
      <p className={styles.hint}>{t.hint} {locale === "zh-CN"
        ? `每层 32×32，最多 ${value.grid === 48 ? 40 : 32} 层。单格尺寸仅影响图片分辨率。`
        : `32×32 per slice, up to ${value.grid === 48 ? 40 : 32} layers. Frame size only affects image resolution.`}</p>
    </>}
  </div>;
}
