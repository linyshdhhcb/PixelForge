import { type Locale, uiText } from "../../shared/i18n/locale";
import * as Select from "@radix-ui/react-select";
import { useState } from "react";
import type { PixelEnginePreference } from "../../../src/contracts/asset-plan";
import { WorkspaceIcon as Icon } from "../../shared/ui/workspace-icon";

export function HomePixelEnginePicker({ value, available, disabled, onChange, locale }: {
  value?: PixelEnginePreference;
  available?: boolean;
  disabled: boolean;
  onChange: (preference: PixelEnginePreference) => void;
  locale: Locale;
}) {
  const [pointerOpen, setPointerOpen] = useState(false);
  const label = uiText(locale, "像素引擎", "Pixel engine");
  const checking = uiText(locale, "检测中…", "Checking…");
  const options = [
    { id: "aseprite", name: available === false ? (uiText(locale, "Aseprite（当前不可用）", "Aseprite (unavailable)")) : "Aseprite",
      disabled: available !== true },
    { id: "pixelbolt", name: "Pixelbolt" },
    { id: "auto", name: uiText(locale, "自动选择", "Automatic") },
  ] as const;
  const current = options.find(option => option.id === value)?.name ?? checking;
  return <Select.Root value={value ?? ""} disabled={disabled} onValueChange={next => onChange(next as PixelEnginePreference)}>
    <Select.Trigger className="pf-brief-engine-trigger" aria-label={label} title={`${label} · ${current}`}
      onPointerDown={() => setPointerOpen(true)} onKeyDown={() => setPointerOpen(false)}>
      <Icon name="bolt" className="pf-brief-engine-icon" />
      <Select.Value placeholder={checking} />
      <Icon name="chevron-down" className="pf-brief-engine-chevron" />
    </Select.Trigger>
    <Select.Portal>
      <Select.Content className="pf-brief-engine-menu" aria-label={label} position="popper" align="start" sideOffset={6}
        collisionPadding={12} data-pointer-open={pointerOpen || undefined}>
        <Select.Viewport>
          {options.map(option => <Select.Item className="pf-brief-engine-option" key={option.id} value={option.id}
            disabled={"disabled" in option && option.disabled}>
            <Select.ItemText>{option.name}</Select.ItemText>
            <Select.ItemIndicator><Icon name="check" /></Select.ItemIndicator>
          </Select.Item>)}
        </Select.Viewport>
      </Select.Content>
    </Select.Portal>
  </Select.Root>;
}
