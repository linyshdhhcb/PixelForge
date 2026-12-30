import { defineCopy, uiText } from "../../shared/i18n/locale";
import { useEffect, useState } from "react";
import { api } from "../../shared/api-client";

export type Labels = typeof copy["en"] | typeof copy["zh-CN"];
export const copy = defineCopy({
  "zh-CN": {
    title: "资产库", project: "所属项目", allProjects: "全部项目", name: "资产名称或 ID", family: "类别",
    status: "状态", tag: "标签", form: "产物形态", all: "全部", search: "检索资产", results: "项资产",
    empty: "当前条件没有匹配资产。", failed: "读取失败，请重试。", loading: "正在读取…", previous: "上一页",
    next: "下一页", back: "返回资产库", revision: "修订", compare: "对照修订", origin: "来源",
    chain: "全部上游修订", directInput: "直接引用", indirectInput: "间接引用",
    activeInput: "当前批准版", unapprovedInput: "暂无批准版", compareInput: "对比当前版",
    dependencies: "关联资产与依赖", noDependencies: "暂无关联修订", metadata: "下载元数据", noPreview: "此修订没有图片预览。",
    approved: "已批准", candidate: "待审核", rejected: "已驳回", emptyStatus: "未生成",
    still: "静态", clip: "动画", tile: "单张瓦片", layout: "布局", none: "无", tagAdd: "添加标签",
    removeTag: "移除", saveFailed: "无法保存标签。", details: "来源与技术质检", blockedExport: "待批准后可下载图片。",
    approve: "批准修订", reject: "驳回修订", promote: "设为当前修订", reviewConfirm: "确认更新此资产修订的审核状态？",
    reviewFailed: "审核未保存。修订可能已变化，请重试。", style: "生效的风格合同", parameters: "资产规格与数据",
    layers: "下载图层 PNG", atlas: "下载图集 PNG",
    importRig: "导入骨骼模型", clear: "清除筛选", retry: "重试", grid: "网格视图", list: "列表视图",
    view: "资产展示方式", noAssets: "素材生成并登记后会出现在这里。", pagination: "资产分页",
    motion: "素材类型", stillMedia: "静态", animatedMedia: "动态", date: "创建时间",
    pausePreviews: "暂停预览", resumePreviews: "继续预览",
    browseProjects: "查看项目", fileUnavailable: "此修订的图片无法读取。", selectedRevision: "查看修订",
    revisionOptions: "修订与对比", noOlderRevision: "只有一个修订", tags: "管理标签",
    stages: "动画范围", frameUnit: "帧", stageUnavailable: "无法读取此阶段的来源修订。",
  },
  en: {
    title: "Asset library", project: "Project", allProjects: "All projects", name: "Asset name or ID", family: "Category",
    status: "Status", tag: "Tag", form: "Output type", all: "All", search: "Search assets", results: "assets",
    empty: "No assets match these filters.", failed: "Could not load the library. Try again.", loading: "Loading…", previous: "Previous",
    next: "Next", back: "Back to library", revision: "Revision", compare: "Compare revision", origin: "Origin",
    chain: "All upstream revisions", directInput: "Direct", indirectInput: "Indirect",
    activeInput: "Current approval", unapprovedInput: "No approved version", compareInput: "Compare with current",
    dependencies: "Related assets and dependencies", noDependencies: "No linked revisions", metadata: "Download metadata", noPreview: "This revision has no image preview.",
    approved: "Approved", candidate: "Pending review", rejected: "Rejected", emptyStatus: "Not generated",
    still: "Still", clip: "Animation", tile: "Single tile", layout: "Layout", none: "None", tagAdd: "Add tag",
    removeTag: "Remove", saveFailed: "Could not save tag.", details: "Provenance and technical checks", blockedExport: "Approve this revision to download images.",
    approve: "Approve revision", reject: "Reject revision", promote: "Set as current revision", reviewConfirm: "Update the review state of this asset revision?",
    reviewFailed: "Review could not be saved. The revision may have changed. Try again.", style: "Effective style contract", parameters: "Asset specification and data",
    layers: "Download layers PNG", atlas: "Download atlas PNG",
    importRig: "Import rigged model", clear: "Clear filters", retry: "Retry", grid: "Grid view", list: "List view",
    view: "Asset view", noAssets: "Generated assets appear here once registered.", pagination: "Asset pages",
    motion: "Media type", stillMedia: "Static", animatedMedia: "Animated", date: "Created",
    pausePreviews: "Pause previews", resumePreviews: "Resume previews",
    browseProjects: "View projects", fileUnavailable: "The image for this revision could not be loaded.", selectedRevision: "Selected revision",
    revisionOptions: "Revisions and comparison", noOlderRevision: "Only one revision", tags: "Manage tags",
    stages: "Animation range", frameUnit: "frames", stageUnavailable: "Could not load the source revision for this stage.",
  },
});
export const families = ["character", "item", "equipment", "vfx", "texture", "tileset", "ui", "portrait", "font", "audio", "map"] as const;
const familyNames: Record<string, [string, string]> = {
  character: ["角色", "Characters"], item: ["道具", "Items"], equipment: ["装备", "Equipment"],
  vfx: ["特效", "Effects"], texture: ["纹理", "Textures"], tileset: ["瓦片集", "Tilesets"],
  ui: ["界面", "UI"], portrait: ["头像", "Portraits"], font: ["字体", "Fonts"],
  audio: ["音频", "Audio"], map: ["地图", "Maps"],
};

export function familyLabel(family: string, locale: keyof typeof copy) {
  return familyNames[family] ? uiText(locale, ...familyNames[family]) : family;
}

export function formLabel(t: Labels, form: string | null) {
  return form === "still" || form === "clip" || form === "tile" || form === "layout" ? t[form] : null;
}

export function useLibraryRequest<T>(url: string | null, refresh = 0, cache: RequestCache = "no-store") {
  const [result, setResult] = useState<{ url: string; value: T } | null>(null);
  const [errorUrl, setErrorUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!url) return;
    const controller = new AbortController();
    void api<T>(url, { signal: controller.signal, cache }).then(value => {
      if (!controller.signal.aborted) { setResult({ url, value }); setErrorUrl(null); }
    }, () => {
      if (!controller.signal.aborted) setErrorUrl(url);
    });
    return () => controller.abort();
  }, [url, refresh, cache]);
  return { data: result?.url === url ? result?.value : undefined, failed: Boolean(url && errorUrl === url) };
}

export function statusLabel(t: Labels, status: string) {
  if (status === "empty") return t.emptyStatus;
  if (status === "approved" || status === "candidate" || status === "rejected") return t[status];
  return status;
}
