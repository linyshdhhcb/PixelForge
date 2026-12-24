"use client";

import { useState, useRef, type FormEvent } from "react";
import * as Select from "@radix-ui/react-select";
import { StudioIcon } from "../../shared/ui/studio-icon";
import { WorkspaceIcon as Icon } from "../../shared/ui/workspace-icon";
import { ApiError, post } from "../../shared/api-client";
import { useProjectWorkspace, media } from "./project-shell";
import { errorCode, Notice } from "./workspace-ui";
import type { Style } from "./types";

async function encodeFile(file: File) {
  if (!file.size || file.size > 675000 || !file.name.toLowerCase().endsWith(".png")) throw new Error("reference_png");
  const bytes = new Uint8Array(await file.arrayBuffer());
  let binary = "";
  for (let at = 0; at < bytes.length; at += 8192) binary += String.fromCharCode(...bytes.subarray(at, at + 8192));
  return btoa(binary);
}
export function StyleReferences({
  style,
  files,
  editable,
  onSaved,
}: {
  style: Style;
  files: { revisionId: string; fileId: string | null }[];
  editable: boolean;
  onSaved: (id: string) => void;
}) {
  const { summary, base, t, projectId } = useProjectWorkspace();
  const [draft, setDraft] = useState<string>();
  const [revision, select] = useState("upload");
  const [extract, setExtract] = useState(false),
    [external, allowExternal] = useState(false);
  const [busy, setBusy] = useState(false),
    [problem, setProblem] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);
  const { references, guide, palette } = style.payload;
  const strict = palette.policy === "strict";
  const locked = style.payload.locks?.includes("palette") || (strict && (!draft || guide?.paletteRef !== draft));
  const pending = references.find((r) => r.revisionId === draft);
  const options = new Map<string, string>();
  for (const variant of summary?.variants ?? []) {
    if (variant.status === "passed" && variant.artifact)
      options.set(
        variant.artifact.revisionId,
        variant.slot.spec.name === variant.slot.spec.variant.label
          ? variant.slot.spec.name
          : variant.slot.spec.name + " · " + variant.slot.spec.variant.label,
      );
  }
  const open = (key?: string) => {
    setProblem("");
    setDraft(key);
    select("upload");
    setExtract(!!key && guide?.paletteRef === key);
    allowExternal(false);
  };
  const save = async (event?: FormEvent<HTMLFormElement>, remove?: string) => {
    event?.preventDefault();
    if (busy || !editable) return;
    setBusy(true);
    setProblem("");
    try {
      const body: Record<string, unknown> = { expected: style.id };
      if (remove) body.source = { type: "remove", id: remove };
      else if (event) {
        const fields = new FormData(event.currentTarget);
        const file = fileRef.current?.files?.[0];
        const src =
          revision === "upload"
            ? { type: "upload", name: file?.name, png: file ? await encodeFile(file) : "" }
            : { type: "revision", id: revision };
        body.source = { ...src, origin: fields.get("origin"), license: fields.get("license"), allowExternal: external };
        body.replace = draft || undefined;
        body.instruction = String(fields.get("instruction")).trim() || undefined;
        body.extract = extract;
        body.strict = extract && (strict || fields.has("strict"));
        body.askVision = external;
      } else return;
      const { style: updated } = await post<{ style: Style }>(base + "/style/references", body);
      open();
      onSaved(updated.id);
    } catch (error) {
      const reason = error instanceof ApiError ? (error.details as { reason?: string })?.reason : undefined;
      setProblem(reason ?? errorCode(error));
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="pw-ref-manager pw-divider" aria-busy={busy}>
      <div className="pw-actions">
        <h3 className="pw-fill">
          {t("项目参考", "Project references")} · {references.length}
        </h3>
        {editable && draft === undefined && references.length < 12 && (
          <button type="button" className="outline" disabled={busy} onClick={() => open("")}>
            <Icon name="upload" />
            {t("添加参考", "Add reference")}
          </button>
        )}
      </div>
      {guide?.rules.map((rule) => (
        <p className="pw-ref-note" key={rule}>
          {rule}
        </p>
      ))}
      {references.map((r) => {
        const proof = r.proof,
          f = proof?.facts,
          src = files.find((x) => x.revisionId === r.revisionId)?.fileId;
        return (
          <article key={r.revisionId} className="pw-ref-row">
            {src && (
              <img
                width="86"
                height="70"
                loading="lazy"
                src={media(projectId, src)}
                alt={proof?.origin ?? r.instruction}
              />
            )}
            <div className="pw-fill">
              <strong>{proof?.origin ?? r.instruction}</strong>
              {proof && (
                <>
                  <p>
                    {proof.license} ·{" "}
                    {proof.allowExternal
                      ? t("已允许模型看图", "Vision authorized")
                      : t("原图仅限本项目", "Image stays in this project")}
                  </p>
                  <small>
                    {r.instruction === "Use as a material and palette reference only."
                      ? t("仅参考材质和配色", "Material and palette only")
                      : r.instruction}
                  </small>
                </>
              )}
              {f && (
                <details>
                  <summary>
                    {f.width} × {f.height} px · {f.distinct} {t("色", "colors")} ·{" "}
                    {f.alpha === "partial" ? t("部分透明", "Partial alpha") : t("二值透明", "Binary alpha")}
                  </summary>
                  <div className="pw-ref-ramp">
                    {f.ramp.map((c) => (
                      <span key={c} style={{ background: c }} title={c} />
                    ))}
                  </div>
                  <small>
                    {t("可见范围", "Visible bounds")} {f.box.join(" × ")} px · {t("描边估计", "Estimated outline")}{" "}
                    {f.border ? f.border + " px" : t("不确定", "Uncertain")}
                  </small>
                  <p>
                    {f.suggestion
                      ? t("模型建议，待核实", "Model suggestion, unverified") +
                        " · " +
                        [f.suggestion.material, f.suggestion.lightFrom, f.suggestion.view].join(" · ")
                      : t("仅本地提取，未使用模型识图。", "Local measurements only. No vision analysis.")}
                  </p>
                  <code>SHA-256 · {proof?.sha256.slice(0, 12)}</code>
                </details>
              )}
            </div>
            {editable && draft === undefined && (
              <div className="pw-actions">
                <button type="button" className="outline" disabled={busy} onClick={() => open(r.revisionId)}>
                  {t("替换参考", "Replace reference")}
                </button>
                <button
                  type="button"
                  className="outline"
                  disabled={busy}
                  onClick={() => void save(undefined, r.revisionId)}
                >
                  {t("移除引用", "Remove reference")}
                </button>
              </div>
            )}
          </article>
        );
      })}
      {editable && draft !== undefined && (
        <form key={draft} className="pw-ref-editor" onSubmit={save}>
          <h4>{pending ? t("替换参考", "Replace reference") : t("添加参考", "Add reference")}</h4>
          <div className="pw-ref-pair">
            <div className="pw-field">
              <span>{t("参考来源", "Reference source")}</span>
              <Select.Root value={revision} onValueChange={select} disabled={busy}>
                <Select.Trigger aria-label={t("参考来源", "Reference source")} className="pf-run-trigger">
                  <Select.Value />
                  <Select.Icon className="pf-run-chevron">
                    <StudioIcon name="chevron-down" />
                  </Select.Icon>
                </Select.Trigger>
                <Select.Portal>
                  <Select.Content
                    position="popper"
                    align="start"
                    sideOffset={5}
                    collisionPadding={12}
                    className="pf-run-menu"
                  >
                    <Select.Viewport className="pf-run-menu-viewport">
                      {[["upload", t("上传 PNG", "Upload PNG")], ...options].map(([id, label]) => (
                        <Select.Item key={id} value={id!} className="pf-run-option">
                          <Select.ItemText>{label}</Select.ItemText>
                          <Select.ItemIndicator className="pf-run-check">
                            <StudioIcon name="check" />
                          </Select.ItemIndicator>
                        </Select.Item>
                      ))}
                    </Select.Viewport>
                  </Select.Content>
                </Select.Portal>
              </Select.Root>
            </div>
            {revision === "upload" && (
              <label className="pw-field">
                PNG · ≤ 675 KB · ≤ 1024 × 1024 px
                <input required type="file" ref={fileRef} accept=".png,image/png" />
              </label>
            )}
            <label className="pw-field">
              {t("作者或出处", "Creator or source")}
              <input name="origin" required maxLength={160} defaultValue={pending?.proof?.origin} />
            </label>
            <label className="pw-field">
              {t("许可与用途", "License and usage")}
              <input name="license" required maxLength={240} defaultValue={pending?.proof?.license} />
            </label>
          </div>
          <label className="pw-field">
            {t("参考说明", "Art direction")}
            <input
              name="instruction"
              maxLength={400}
              placeholder={t("例如，沿用釉面的高光和深蓝投影", "For example, match the glaze and navy shadows")}
              defaultValue={pending?.instruction}
            />
          </label>
          <label>
            <input type="checkbox" checked={extract} disabled={locked} onChange={(e) => setExtract(e.target.checked)} />
            {locked
              ? t("已锁定现有严格色板", "Current strict palette is locked")
              : t("使用图中色板（2–256 色）", "Use reference palette (2–256 colors)")}
          </label>
          {extract && !strict && (
            <label>
              <input type="checkbox" name="strict" />
              {t("严格限制可见像素用色", "Enforce visible colors")}
            </label>
          )}
          <label>
            <input type="checkbox" checked={external} onChange={(e) => allowExternal(e.target.checked)} />
            {t(
              "授权将原图发给支持看图的内置模型，获取材质、光照和视角建议",
              "Allow sending the image to the configured vision model for material, lighting and view suggestions",
            )}
          </label>
          <div className="pw-actions">
            <button type="submit" className="primary" disabled={busy}>
              {busy ? t("保存中…", "Saving…") : t("保存参考", "Save reference")}
            </button>
            <button type="button" className="outline" disabled={busy} onClick={() => open()}>
              {t("取消", "Cancel")}
            </button>
          </div>
        </form>
      )}
      {problem &&
        (problem.startsWith("reference_") ? (
          <p role="alert">
            {problem === "reference_palette_size"
              ? t("请用 2–256 色的 PNG，或取消使用图中色板。", "Use a 2–256 color PNG or keep the project palette.")
              : t(
                  "请检查 PNG 的格式、尺寸、大小和项目权限。",
                  "Check PNG format, dimensions, size and project access.",
                )}
          </p>
        ) : (
          <Notice code={problem} />
        ))}
      <small>
        {t(
          "从下次规划起生效。移除引用后保留已选色板，已生成的素材不变。",
          "Applies to future plans. Removing a reference keeps the selected palette and existing outputs.",
        )}
      </small>
    </section>
  );
}
