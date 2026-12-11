import * as Select from "@radix-ui/react-select";
import type { PixelEnginePreference } from "../../../src/contracts/asset-plan";
import { WorkspaceIcon as Icon } from "../../shared/ui/workspace-icon";

export function HomePixelEnginePicker({ value, available, disabled, onChange, zh }: {
  value?: PixelEnginePreference;
  available?: boolean;
  disabled: boolean;
  onChange: (preference: PixelEnginePreference) => void;
  zh: boolean;
}) {
  const label = zh ? "像素引擎" : "Pixel engine";
  const checking = zh ? "检测中…" : "Checking…";
  const options = [
    { id: "aseprite", name: available === false ? (zh ? "Aseprite（当前不可用）" : "Aseprite (unavailable)") : "Aseprite",
      disabled: available !== true },
    { id: "pixelbolt", name: "Pixelbolt" },
    { id: "auto", name: zh ? "自动选择" : "Automatic" },
  ] as const;
  const current = options.find(option => option.id === value)?.name ?? checking;
  return <Select.Root value={value ?? ""} disabled={disabled} onValueChange={next => onChange(next as PixelEnginePreference)}>
    <Select.Trigger className="pf-brief-engine-trigger" aria-label={label} title={`${label} · ${current}`}>
      <Icon name="layers" className="pf-brief-engine-icon" />
      <Select.Value placeholder={checking} />
      <Icon name="chevron-down" className="pf-brief-engine-chevron" />
    </Select.Trigger>
    <Select.Portal>
      <Select.Content className="pf-brief-engine-menu" aria-label={label} position="popper" align="start" sideOffset={6} collisionPadding={12}>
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
