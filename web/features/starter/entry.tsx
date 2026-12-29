"use client";
import { uiText } from "../../shared/i18n/locale";
import { online, repository } from "../../shared/demo";
import Link from "next/link";
import { useState, useRef } from "react";
import { useRouter } from "next/navigation";
import { useWorkspace } from "../../shared/layout/app-shell";
import { WorkspaceIcon as Icon } from "../../shared/ui/workspace-icon";
import { post, ApiError } from "../../shared/api-client";
import type { ImportResult } from "../../../src/contracts/recipe-pack";
import "./starter.css";

export function StarterEntry({ demo }: { demo: boolean }) {
  const { locale } = useWorkspace(),
    router = useRouter();
  const picker = useRef<HTMLInputElement>(null);
  const [busy, wait] = useState(false),
    [error, fail] = useState("");
  async function load(file: File) {
    wait(true);
    fail("");
    try {
      if (file.size > 720000 || !file.size) throw Error("size");
      const bytes = new Uint8Array(await file.arrayBuffer());
      let binary = "";
      for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
      const result = await post<ImportResult>("/api/v1/projects/prj_local/recipe-import", { archive: btoa(binary) });
      router.push("/library?project=" + result.projectId);
    } catch (e) {
      fail(
        e instanceof ApiError && e.message === "capability_missing"
          ? uiText(locale, "已关闭外部配方导入", "Recipe import is disabled")
          : uiText(locale, "导入失败。请选择 PixelForge 配方 ZIP（最大 720 KB），检查文件后重试。", "Import failed. Check your PixelForge recipe ZIP (720 KB max) and try again."),
      );
    } finally {
      wait(false);
    }
  }
  return (
    <div className="pf-starter-row">
      {demo && (
        <Link href="/starter" className="pf-starter-link">
          <Icon name="gamepad" />
          <strong>{uiText(locale, "试玩深渊魔剑", "Play Abyss Blade")}</strong>
          <span>{online ? (uiText(locale, "在线试玩 · 无需密钥", "Play online · No key needed")) : uiText(locale, "离线示例 · 无需模型密钥", "Offline demo · No key needed")}</span>
          <Icon name="arrow" />
        </Link>
      )}
      {online ? <a className="pf-recipe-btn" href={repository}>{uiText(locale, "获取本地完整版", "Get PixelForge")}</a> : <>
      <input
        hidden
        ref={picker}
        type="file"
        accept=".zip"
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = "";
          if (f) void load(f);
        }}
      />
      <button type="button" className="pf-recipe-btn" disabled={busy} onClick={() => picker.current?.click()}>
        <Icon name="upload" />
        {busy ? (uiText(locale, "正在导入…", "Importing…")) : uiText(locale, "导入配方包", "Import recipe ZIP")}
      </button></>}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
