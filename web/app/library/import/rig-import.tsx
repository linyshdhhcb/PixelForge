"use client";
import { defineCopy } from "../../../shared/i18n/locale";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import type { RigBakeResult, RigSourceView } from "../../../../src/contracts/rig-import";
import { AssetPreview } from "../../../shared/assets/asset-preview";
import { copy as previewCopy } from "../../../shared/copy/prop-copy";
import { studioCopy } from "../../../shared/copy/studio-copy";
import { ImageDownloads } from "../../../shared/assets/image-downloads";
import { projectIdPattern, type Project } from "../../../features/projects/project-session";
import { api, post } from "../../../shared/api-client";
import { useWorkspace } from "../../../shared/layout/app-shell";

const labels = defineCopy({
  "zh-CN": {
    title: "导入骨骼模型", back: "返回资产库", project: "项目", chooseProject: "选择项目", sources: "已导入模型", chooseSource: "选择模型",
    uploadTitle: "上传模型", uploadHint: "支持 GLB 和资源内嵌的 glTF 2.0，单个文件上限 16 MB。", file: "模型文件", license: "素材许可",
    chooseFile: "选择文件", emptyFile: "尚未选择",
    chooseLicense: "选择许可", authorized: "我已获得使用授权", credit: "作者或出处（选填）", upload: "导入模型", reading: "正在读取模型…",
    animation: "原始动画", options: "动画设置", unselected: "导入模型后选择动画。", seconds: "秒", joints: "关节", triangles: "三角面",
    size: "帧尺寸", direction: "朝向", fps: "采样帧率", playback: "播放方式", loop: "循环", once: "单次",
    bake: "生成像素动画", preview: "动画预览与下载", awaiting: "提交后可在这里预览和下载。", loading: "正在读取…",
    queued: "任务已排队", running: "正在烘焙动画…", failed: "生成失败", retry: "重试烘焙", downloadData: "下载动画 JSON",
    openAsset: "查看资产修订", failedRequest: "请求失败，请检查项目或文件后重试。",
    external_resource: "文件引用了外部资源。请导出 GLB，或将纹理和缓冲区内嵌到 glTF 后重试。",
    no_supported_animations: "文件没有可用的骨骼动画。导出时请包含动画片段。",
    animated_skin_required: "文件没有带蒙皮的网格。导出时请包含骨骼和蒙皮权重。",
    required_extension: "文件需要当前导入器未支持的 glTF 扩展。请关闭压缩后导出核心 glTF。",
    payload_too_large: "模型超过 16 MB。请缩小纹理或简化网格后重试。",
    invalid_gltf: "无法解析这个 glTF 文件，请检查导出的格式。",
    cancelled: "任务已取消",
    directions: { S: "南", E: "东", N: "北", W: "西" },
  },
  en: {
    title: "Import rigged model", back: "Back to asset library", project: "Project", chooseProject: "Choose a project", sources: "Imported models", chooseSource: "Choose a model",
    uploadTitle: "Upload a model", uploadHint: "GLB and self-contained glTF 2.0 files up to 16 MB.", file: "Model file", license: "Material license",
    chooseFile: "Choose file", emptyFile: "No file selected",
    chooseLicense: "Choose a license", authorized: "I have permission to use this material", credit: "Author or source (optional)", upload: "Import model", reading: "Reading the model…",
    animation: "Source animation", options: "Animation settings", unselected: "Import a model to select an animation.", seconds: "s", joints: "joints", triangles: "triangles",
    size: "Frame size", direction: "Facing", fps: "Sample rate", playback: "Playback", loop: "Loop", once: "Once",
    bake: "Bake pixel animation", preview: "Animation preview and download", awaiting: "Submit an animation to preview and download it here.", loading: "Loading…",
    queued: "Queued", running: "Baking animation…", failed: "Bake failed", retry: "Retry bake", downloadData: "Download animation JSON",
    openAsset: "View asset revision", failedRequest: "Request failed. Check the project or file and try again.",
    external_resource: "The model refers to external resources. Export a GLB or embed the buffers and textures in your glTF file.",
    no_supported_animations: "The model contains no usable skeletal animation. Include animation clips when you export it.",
    animated_skin_required: "The file has no skinned mesh. Include the skeleton and skin weights when you export it.",
    required_extension: "The model requires an unsupported glTF extension. Export core glTF with compression disabled.",
    payload_too_large: "The model exceeds 16 MB. Reduce texture dimensions or simplify the mesh and try again.",
    invalid_gltf: "This glTF file could not be parsed. Check your export format.",
    cancelled: "Cancelled",
    directions: { S: "South", E: "East", N: "North", W: "West" },
  },
});

type BakeJob = { id: string; state: string; result: RigBakeResult | null; error?: { code?: string; details?: { reason?: string } } | null };
type Note = { reason?: string; code?: string };
const emptySources: RigSourceView[] = [];
const terminal = new Set(["succeeded", "failed", "cancelled", "needs_attention"]);

export function RigImport() {
  const { locale } = useWorkspace();
  const t = labels[locale];
  const router = useRouter();
  const params = useSearchParams();
  const savedProject = params.get("project") ?? "";
  const project = projectIdPattern.test(savedProject) ? savedProject : "";
  const sourceId = params.get("source");
  const jobId = params.get("job");
  const apiPath = `/api/v1/projects/${encodeURIComponent(project)}`;
  const [projects, setProjects] = useState<Project[]>([]);
  const [sourceList, setSourceList] = useState<{ project: string; values: RigSourceView[] }>();
  const [job, setJob] = useState<BakeJob>();
  const [jobError, setJobError] = useState<string>();
  const [pollVersion, setPollVersion] = useState(0);
  const [busy, setBusy] = useState<"upload" | "bake" | undefined>();
  const [chosenFile, setChosenFile] = useState<{ project: string; name: string }>();
  const [issue, setIssue] = useState<Note>();
  const sources = sourceList?.project === project ? sourceList.values : emptySources;
  const source = sources.find(item => item.id === sourceId);
  const activeJob = job?.id === jobId ? job : undefined;
  const running = Boolean(activeJob && !terminal.has(activeJob.state));
  const awaitingJob = Boolean(jobId && !activeJob && jobError !== jobId);
  const output = activeJob?.result?.output;

  function location(projectId: string, sourceId?: string, jobId?: string) {
    const query = new URLSearchParams({ ...(projectId && { project: projectId }), ...(sourceId && { source: sourceId }),
      ...(jobId && { job: jobId }) });
    return `/library/import${query.size ? `?${query}` : ""}`;
  }

  useEffect(() => {
    const controller = new AbortController();
    api<{ projects: Project[] }>("/api/v1/projects", { signal: controller.signal })
      .then(result => setProjects(result.projects), () => { if (!controller.signal.aborted) setIssue({}); });
    return () => controller.abort();
  }, []);

  useEffect(() => {
    if (!project) return;
    const controller = new AbortController();
    api<{ sources: RigSourceView[] }>(`${apiPath}/rig-sources`, { signal: controller.signal })
      .then(result => setSourceList({ project, values: result.sources }), () => { if (!controller.signal.aborted) setIssue({}); });
    return () => controller.abort();
  }, [apiPath, project]);

  useEffect(() => {
    if (!project || !jobId || !/^job_[a-z0-9]+$/.test(jobId)) return;
    const controller = new AbortController();
    let timer: number | undefined;
    async function poll() {
      try {
        const result = await api<{ job: BakeJob }>(`${apiPath}/jobs/${jobId}`, { signal: controller.signal });
        if (controller.signal.aborted) return;
        setJob(result.job);
        setJobError(undefined);
        if (!terminal.has(result.job.state)) timer = window.setTimeout(poll, 750);
      } catch {
        if (!controller.signal.aborted && jobId) setJobError(jobId);
      }
    }
    void poll();
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [apiPath, jobId, pollVersion, project]);

  async function upload(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !project) return;
    const form = event.currentTarget;
    const data = new FormData(form);
    const file = data.get("file");
    if (!(file instanceof File) || !file.size) return;
    if (file.size > 16 * 1024 * 1024) { setIssue({ code: "payload_too_large" }); return; }
    setBusy("upload");
    setIssue(undefined);
    try {
      const query = new URLSearchParams({ name: file.name, credit: String(data.get("credit") ?? ""), license: String(data.get("license")) });
      const response = await fetch(`${apiPath}/rig-sources?${query}`, {
        method: "POST", headers: { "content-type": "application/octet-stream" }, body: file,
      });
      const result = await response.json();
      if (!response.ok) { setIssue({ reason: result.details?.reason, code: result.code }); return; }
      const added = result.source as RigSourceView;
      setSourceList({ project, values: [added, ...sources.filter(item => item.id !== added.id)] });
      form.reset();
      setChosenFile(undefined);
      router.replace(location(project, added.id), { scroll: false });
    } catch { setIssue({}); }
    finally { setBusy(undefined); }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || running || awaitingJob || !source) return;
    const data = new FormData(event.currentTarget);
    setBusy("bake");
    setIssue(undefined);
    try {
      const queued = await post<{ jobId: string }>(`${apiPath}/rig-bakes`, {
        sourceId: source.id, animation: Number(data.get("animation")), size: Number(data.get("size")),
        direction: data.get("direction"), fps: Number(data.get("fps")), playback: data.get("playback"),
      });
      router.replace(location(project, source.id, queued.jobId), { scroll: false });
    } catch { setIssue({}); }
    finally { setBusy(undefined); }
  }

  async function retry() {
    if (!activeJob || busy) return;
    setBusy("bake");
    setIssue(undefined);
    try {
      const result = await post<{ job: BakeJob }>(`${apiPath}/jobs/${activeJob.id}/retry`, {});
      setJob(result.job);
      setPollVersion(previous => previous + 1);
    } catch { setIssue({}); }
    finally { setBusy(undefined); }
  }

  const messageFor = (note: Note) => {
    const key = (note.reason ?? note.code) as keyof typeof t;
    const message = t[key];
    return typeof message === "string" ? message : t.failedRequest;
  };
  const fileStem = activeJob?.result?.fileStem ?? "";

  return <main className="pf-studio pf-studio-main pf-library pf-rig-import">
    <header className="pf-stage-heading">
      <h1>{t.title}</h1>
      <Link className="outline" href={project ? `/library?project=${encodeURIComponent(project)}` : "/library"}>{t.back}</Link>
    </header>
    <div className="pf-library-filters">
      <label>{t.project}
        <select value={project} disabled={Boolean(busy)} onChange={event => { setIssue(undefined); router.replace(location(event.target.value)); }}>
          <option value="">{t.chooseProject}</option>
          {projects.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select>
      </label>
      {project && <label>{t.sources}
        <select value={source?.id ?? ""} disabled={Boolean(busy)} onChange={event => router.replace(location(project, event.target.value), { scroll: false })}>
          <option value="">{t.chooseSource}</option>
          {sources.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select>
      </label>}
    </div>
    {project && <div className="pf-rig-grid">
      <div className="pf-rig-controls">
        <section className="pf-studio-panel pf-rig-panel">
          <h2>{t.uploadTitle}</h2><p>{t.uploadHint}</p>
          <form key={project} onSubmit={upload}>
            <label>{t.file}
              <span className="pf-rig-file">
                <span aria-hidden="true">{t.chooseFile}</span>
                <span aria-hidden="true">{chosenFile?.project === project ? chosenFile.name : t.emptyFile}</span>
                <input type="file" name="file" accept=".glb,.gltf" aria-label={t.file} required onChange={event => {
                  const selected = event.currentTarget.files?.[0];
                  setChosenFile(selected ? { project, name: selected.name } : undefined);
                }} />
              </span>
            </label>
            <label>{t.license}<select name="license" defaultValue="" required>
              <option value="" disabled>{t.chooseLicense}</option><option>CC0-1.0</option><option>CC-BY-4.0</option>
              <option value="Authorized by uploader">{t.authorized}</option>
            </select></label>
            <label>{t.credit}<input name="credit" type="text" autoComplete="off" maxLength={600} /></label>
            <button type="submit" className="primary" disabled={Boolean(busy)}>{busy === "upload" ? t.reading : t.upload}</button>
          </form>
        </section>
        <section className="pf-studio-panel pf-rig-panel">
          <h2>{t.options}</h2>
          {!source ? <p>{t.unselected}</p> : <>
            <p><strong>{source.name}</strong> · {source.jointCount} {t.joints} · {source.triangles} {t.triangles}</p>
            <form key={source.id} onSubmit={submit}>
              <label>{t.animation}
                <select name="animation" defaultValue={source.animations.find(clip => clip.available)?.index}>
                  {source.animations.map(clip => <option key={clip.index} value={clip.index} disabled={!clip.available}>
                    {clip.name} · {(clip.durationMs / 1000).toLocaleString(locale, { maximumFractionDigits: 2 })} {t.seconds}
                  </option>)}
                </select>
              </label>
              <div className="pf-library-filters">
                <label>{t.size}<select name="size" defaultValue="64">{[32, 64, 128].map(size => <option key={size} value={size}>{size} × {size}</option>)}</select></label>
                <label>{t.direction}<select name="direction" defaultValue="E">{Object.entries(t.directions).map(([key, label]) =>
                  <option key={key} value={key}>{label}</option>)}</select></label>
                <label>{t.fps}<select name="fps" defaultValue="12">{[8, 12, 16].map(fps => <option key={fps}>{fps}</option>)}</select></label>
                <label>{t.playback}<select name="playback"><option value="loop">{t.loop}</option><option value="once">{t.once}</option></select></label>
              </div>
              <button type="submit" className="primary" disabled={Boolean(busy) || running || awaitingJob}>{busy === "bake" || running ? t.running : t.bake}</button>
            </form>
          </>}
        </section>
      </div>
      <section className="pf-studio-panel pf-rig-panel" aria-labelledby="rig-preview">
        <h2 id="rig-preview">{t.preview}</h2>
        {issue && <p className="error" role="alert">{messageFor(issue)}</p>}
        {jobError === jobId && !activeJob && <p className="error" role="alert">{t.failedRequest}</p>}
        {!output && !activeJob && <p>{jobId && jobError !== jobId ? t.loading : t.awaiting}</p>}
        {activeJob && !output && <p role="status">{activeJob.state === "queued" ? t.queued
          : activeJob.state === "running" ? t.running : activeJob.state === "cancelled" ? t.cancelled : `${t.failed} · ${messageFor({
            reason: activeJob.error?.details?.reason, code: activeJob.error?.code,
          })}`}</p>}
        {activeJob?.state === "failed" && <button type="button" className="outline" disabled={Boolean(busy)} onClick={() => void retry()}>{t.retry}</button>}
        {output && <>
          <h3>{output.title}</h3>
          <div className="canvas"><AssetPreview key={output.revisionId} image={output} src={`${apiPath}/media/${output.fileId}`}
            preview={output.preview} t={previewCopy[locale]} /></div>
          <ImageDownloads key={output.fileId} media={`${apiPath}/media/${output.fileId}`} name={fileStem} t={studioCopy[locale]}
            atlas={output.preview?.kind === "animation"} animatedGif={output.preview?.kind === "animation" && output.preview.frames.length > 1}
            gifAsFormat preferGif />
          <div className="downloads">
            {output.metadataFileId && <a className="outline" href={`${apiPath}/media/${output.metadataFileId}/download?format=json&name=${fileStem}`}>{t.downloadData}</a>}
            <Link className="outline" href={`/library?${new URLSearchParams({ project, asset: output.assetId, revision: output.revisionId })}`}>{t.openAsset}</Link>
          </div>
        </>}
      </section>
    </div>}
  </main>;
}
