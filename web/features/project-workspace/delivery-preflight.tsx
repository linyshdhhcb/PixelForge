import { useProjectWorkspace } from "./project-shell";
import { DeliveryDetails, formatBytes } from "../../shared/assets/delivery-details";

export type Problem = { code: string; revisionId: string; requiredBy?: string | null };
export type AssetPlan = {
  revisionIds: string[]; dependencies: string[]; files: number; bytes: number; problems: Problem[];
};
export type DeliveryPreview = {
  revisionIds: string[]; digest: string | null; problems: Problem[];
  partitions: {
    revisionIds: string[]; dependencies: string[]; contentBytes: number; warnings?: string[];
    files: { path: string; bytes: number }[];
    manifest: { profile?: string; projectId?: string; entries: { revisionId: string; name: string }[] };
  }[];
};

export function selectionKey(ids: string[]) {
  return JSON.stringify([...ids].sort());
}

// A response may be for the same project and still describe a previous selection.
export function matchesPreview(plan: DeliveryPreview, project: string, key: string) {
  return selectionKey(plan.revisionIds) === key &&
    (plan.problems.length > 0 ? !plan.digest && !plan.partitions.length :
      !!plan.digest && selectionKey(plan.partitions.flatMap(p => p.revisionIds)) === key &&
      plan.partitions.length <= 4 && plan.partitions.every(p =>
        p.revisionIds.length > 0 && p.revisionIds.length <= 500 &&
        (!p.manifest.projectId || p.manifest.projectId === project) &&
        (!p.manifest.profile || p.manifest.profile === "portable-v1")));
}

export function DeliveryProblems({ problems, names, exclude }: {
  problems: Problem[]; names: Map<string, string>; exclude: (revisionId: string) => void;
}) {
  const { t } = useProjectWorkspace();
  const reasons: Record<string, string> = {
    not_found: t("文件或版本不可用，请检查来源。", "File or revision unavailable. Check the source."),
    not_approved: t("请重新选择已采用版本。", "Select the active approved revision."),
    unsupported_asset: t("当前目标不支持这种素材，请更换目标或移出选择。", "Choose another target or deselect the unsupported asset."),
    material_license_required: t("请先核对素材授权。", "Check the material license first."),
    voxel_target_unsupported: t("请从单素材下载体素 ZIP。", "Use the individual voxel ZIP for this model."),
    invalid_revision: t("版本内容不完整，请返回验收页核对。", "Incomplete revision. Check it in Review."),
    invalid_file: t("文件校验失败，请检查源文件。", "File validation failed. Check the original."),
  };
  return <ul className="pw-rows" role="alert">{problems.map((issue, i) => {
    const source = issue.requiredBy ?? issue.revisionId;
    return <li className="pw-row" key={issue.revisionId + i}>
      <div className="pw-fill" style={{ overflowWrap: "anywhere" }}>
        <strong>{names.get(issue.revisionId) ?? issue.revisionId}</strong>
        {issue.requiredBy && <p>{t("依赖来源", "Required by")} · {names.get(source) ?? source}</p>}
        <p>{reasons[issue.code] ?? t("请检查素材与依赖。", "Check this asset and its dependencies.")}</p>
      </div>
      {names.has(source) && <button type="button" className="outline" onClick={() => exclude(source)}
        aria-label={t("取消勾选", "Deselect") + " · " + names.get(source)}>
        {t("取消勾选", "Deselect")}
      </button>}
    </li>;
  })}</ul>;
}

export function PackageDetails({ plan, count, godot }: { plan?: AssetPlan; count: number; godot: boolean }) {
  const { t, locale } = useProjectWorkspace();
  const zh = locale === "zh-CN";
  const rows = [
    { label: t("交付内容", "Contents"), value: godot ? t("Godot 4.3 角色与物件资源", "Godot 4.3 characters and items")
      : t("素材文件、运行依赖和 manifest.json", "Asset files, runtime dependencies and manifest.json") },
  ];
  if (plan) {
    rows.push({ label: t("自动依赖", "Dependencies"), value: String(plan.dependencies.length) },
      { label: t("源文件", "Source files"), value: plan.files + t(" 个文件 · ", " files · ") + formatBytes(plan.bytes, zh) });
  }
  return <DeliveryDetails zh={zh} rows={rows} note={godot
    ? t("仅支持角色基础稿、角色动作与物件。请另行在引擎内验证导入。", "Supports character bases, clips and items. Verify import in the engine.")
    : count > 500
      ? t("每组最多 500 项，逐包确认生成。", "Confirm separate packages of up to 500 selections each.")
      : t("预检只核对文件，生成 ZIP 后再下载。", "Preview checks files. Build the ZIP to download it.")} />;
}
