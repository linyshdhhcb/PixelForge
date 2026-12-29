"use client";
import { defineCopy } from "../i18n/locale";

import { useLayoutEffect, useRef, useState } from "react";
import type { SlotOutput } from "../../../src/contracts/asset-plan";
import { VOXEL_FILES, type VoxelFileKind } from "../../../src/contracts/voxel";
import { online } from "../demo";
import { useWorkspace } from "../layout/app-shell";
import { WorkspaceIcon as Icon } from "../ui/workspace-icon";
import { downloadFile } from "./download-file";
import { SliceStack } from "./slice-stack";
import { VoxelPreview } from "./voxel-preview";
import "./voxel-delivery.css";

type Revision = {
  id: string; status: string; technicalReport: unknown;
  files: { id: string; fileKey?: string; role?: string; mime: string; metadata: Record<string, unknown> }[];
};
type Source = { revision: Revision; title?: string } | { artifact: SlotOutput };
type Format = VoxelFileKind | "voxel-zip";
type Delivery = { revisionId: string; size: number; files: Record<VoxelFileKind, string> };
const labels = defineCopy({
  "zh-CN": {
    "voxel-zip": "下载单件体素 ZIP", glb: "模型 GLB", vox: "源文件 VOX", cover: "封面 PNG", atlas: "八向图 PNG",
    metadata: "视角 JSON", "voxel-recipe": "配方 JSON", saving: "下载中…", failure: "下载失败，请检查文件后重试。",
    package: "含 VOX、GLB、封面、八向图和配方", revision: "修订", single:"单件素材",
    group: "体素文件", unavailable: "此修订的体素文件不可用，请检查质检结果。", local: "请在本地工作区查看此素材。",
    warning: "项目 ZIP 只包含体素素材的二维封面。请在单素材下载中另存体素 ZIP，获取模型和配方。",
  },
  en: {
    "voxel-zip": "Download single voxel ZIP", glb: "GLB model", vox: "VOX source", cover: "PNG cover", atlas: "PNG atlas",
    metadata: "Views JSON", "voxel-recipe": "Recipe JSON", saving: "Downloading…", failure: "Check the file and retry the download.",
    package: "VOX, GLB, cover, eight views and recipe", revision: "Revision", single:"Single asset",
    group: "Voxel files", unavailable: "Voxel files unavailable for this revision. Check the quality report.", local: "Open this asset in the local workspace.",
    warning: "The project ZIP includes only the 2D cover of each voxel asset. Save the voxel ZIP under Individual downloads for the model and recipe.",
  },
});
const order = ["glb", "vox", "cover", "atlas", "metadata", "voxel-recipe"] as const;

export function isVoxelRevision(revision?: Revision) {
  return (revision?.technicalReport as { spec?: { production?: string } } | null)?.spec?.production === "voxel-static" ||
    !!revision?.files.some(file => file.fileKey === VOXEL_FILES.glb.key);
}

function delivery(source: Source): Delivery | undefined {
  const files = {} as Delivery["files"];
  if ("revision" in source) {
    const { revision } = source;
    const report = revision.technicalReport as { referenceOnly?: boolean; license?: { status?: string }; qa?: { license?: { status?: string } } } | null;
    const license = report?.license ?? report?.qa?.license;
    if (revision.status !== "approved" || revision.files.length !== order.length || report?.referenceOnly ||
        license?.status === "missing" || license?.status === "blocked") return;
    for (const kind of order) {
      const spec = VOXEL_FILES[kind];
      const file = revision.files.find(f => f.fileKey === spec.key && f.role === spec.role && f.mime === spec.mime);
      if (!file) return;
      files[kind] = file.id;
    }
    const size = Number(revision.files.find(file => file.id === files.cover)?.metadata.width);
    if (size === 64 || size === 128) return { files, size, revisionId: revision.id };
    return;
  }
  const { artifact } = source;
  const atlas = artifact.auxiliary?.find(file => file.key === "atlas");
  if (!atlas || !artifact.metadataFileId || !artifact.modelFiles || artifact.modelFiles.length !== 3) return;
  files.cover = artifact.fileId;
  files.atlas = atlas.fileId;
  files.metadata = artifact.metadataFileId;
  for (const file of artifact.modelFiles) files[file.format] = file.fileId;
  if (order.every(kind => files[kind])) return { files, size: artifact.width, revisionId: artifact.revisionId };
}

export function approvedAtlas(revision: Revision) {
  const current = delivery({revision});
  if(current && new Set(Object.values(current.files)).size===order.length)
    return {id:current.files.atlas,size:current.size};
}

export function VoxelDelivery(props: Source & { projectId: string; mode: "preview" | "downloads" }) {
  const { localTools, locale } = useWorkspace();
  if (online || !localTools) return props.mode === "preview" ? <p role="status">{labels[locale].local}</p> : null;
  const current = delivery(props);
  if (!current || new Set(Object.values(current.files)).size !== order.length)
    return <p role="status">{labels[locale].unavailable}</p>;
  const key = props.projectId + ":" + current.revisionId;
  if (props.mode === "preview") return <div className="pf-voxel-viewer" data-revision={current.revisionId}>
    <VoxelPreview key={key} projectId={props.projectId} glbId={current.files.glb} atlasId={current.files.atlas} size={current.size} locale={locale} />
    <SliceStack key={key+"-stack"} project={props.projectId} recipe={current.files["voxel-recipe"]} locale={locale} />
  </div>;
  const title = "artifact" in props ? props.artifact.title : props.title;
  return <VoxelDownloads key={key} projectId={props.projectId} current={current} title={title} />;
}

function VoxelDownloads({ projectId, current, title }: { projectId: string; current: Delivery; title?: string }) {
  const { locale } = useWorkspace();
  const t = labels[locale];
  const [busy, setBusy] = useState<Format>();
  const [failed, setFailed] = useState(false);
  const pending = useRef<AbortController | null>(null);
  // The parent keys this panel by project and revision. Cancel before a replacement is painted.
  useLayoutEffect(() => () => { pending.current?.abort(); }, []);
  async function save(kind: Format) {
    if (pending.current) return;
    const request = new AbortController();
    pending.current = request;
    setBusy(kind);
    setFailed(false);
    const zip = kind === "voxel-zip";
    const fileId = current.files[zip ? "glb" : kind];
    const filename = zip ? "voxel.zip" : VOXEL_FILES[kind].name;
    const format = zip ? kind : filename.split(".").at(-1);
    try {
      const url = "/api/v1/projects/" + encodeURIComponent(projectId) + "/media/" + encodeURIComponent(fileId);
      await downloadFile(url + "/download?format=" + format, current.revisionId + "-" + filename, request.signal);
    } catch {
      if (!request.signal.aborted) setFailed(true);
    } finally {
      pending.current = null;
      if (!request.signal.aborted) setBusy(undefined);
    }
  }
  const button = (kind: Format) => <button key={kind} type="button" data-file={kind}
    className={kind === "voxel-zip" ? "primary" : "outline"} disabled={!!busy} onClick={() => void save(kind)}>
    {kind === "voxel-zip" && <Icon name="download" />}{busy === kind ? t.saving : t[kind]}
  </button>;
  return <div className="pf-voxel-downloads" role="group" aria-label={t.group} data-revision={current.revisionId} aria-busy={!!busy}>
    <div className="pf-voxel-package-info">
      <strong>{title || t.single}</strong>
      <span>{t.revision} <bdi>{current.revisionId}</bdi></span>
      <span>{t.package}</span>
    </div>
    {button("voxel-zip")}
    <div className="pf-voxel-files">{order.map(button)}</div>
    {failed && <p role="alert">{t.failure}</p>}
  </div>;
}

export function VoxelCoverWarning() {
  const { locale, localTools } = useWorkspace();
  if (online || !localTools) return null;
  return <p className="pf-voxel-warning" role="status"><Icon name="info" />{labels[locale].warning}</p>;
}
