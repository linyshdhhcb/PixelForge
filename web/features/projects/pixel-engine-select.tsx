"use client";

import { useEffect, useRef, useState } from "react";
import type { PixelEnginePreference } from "../../../src/contracts/asset-plan";
import { api } from "../../shared/api-client";
import { useWorkspace } from "../../shared/layout/app-shell";

export function pixelEngineName(id: string) {
  return id === "aseprite" ? "Aseprite" : id === "pixelbolt" ? "Pixelbolt" : id === "openbone" ? "OpenBone" : id;
}

export function useAsepriteAvailability(enabled = true) {
  const [available, setAvailable] = useState<boolean>();
  const probe = useRef<Promise<boolean> | null>(null);
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    const pending = api<{ aseprite: { available: boolean } }>("/api/v1/generation/pixel-engines", { signal: controller.signal })
      .then(result => result.aseprite.available, () => false);
    probe.current = pending;
    void pending.then(value => { if (!controller.signal.aborted) setAvailable(value); });
    return () => { controller.abort(); probe.current = null; };
  }, [enabled]);
  return { available, whenReady: () => probe.current ?? Promise.resolve(false) };
}

export function PixelEngineSelect({ value, onChange, className, disabled = false }: {
  value: PixelEnginePreference | undefined;
  onChange: (value: PixelEnginePreference) => void;
  className: string;
  disabled?: boolean;
}) {
  const { locale } = useWorkspace();
  const zh = locale === "zh-CN";
  const { available } = useAsepriteAvailability();
  return <label className={className}>
    {zh ? "像素引擎" : "Pixel engine"}
    <select name="pixelEnginePreference" value={value ?? ""} disabled={disabled || value === undefined}
      onChange={event => onChange(event.target.value as PixelEnginePreference)}>
      {value === undefined && <option value="" disabled>{zh ? "读取偏好…" : "Loading preference…"}</option>}
      <option value="auto">{zh ? "自动选择" : "Automatic"}</option>
      <option value="pixelbolt">Pixelbolt</option>
      <option value="aseprite" disabled={available !== true}>
        {available === true ? "Aseprite" : zh ? "Aseprite（当前不可用）" : "Aseprite (unavailable)"}
      </option>
    </select>
  </label>;
}
