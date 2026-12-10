import { useEffect, useRef } from "react";
import type { PlanIR, PlanSlot } from "../../../../src/contracts/asset-plan";
import type { copy } from "../../../shared/copy/prop-copy";
import type { StudioCopy } from "../../../shared/copy/studio-copy";
import { AssetThumb, DetailPanel, profileIcons } from "../asset-detail";
import { StudioIcon } from "../../../shared/ui/studio-icon";
import { pixelEngineName } from "../../projects/pixel-engine-select";

type PropCopy = (typeof copy)[keyof typeof copy];
export function isRunnable(slot: PlanSlot) {
  return slot.requirement !== "excluded" && slot.blockedBy.length === 0 && slot.engine !== null;
}

type Props = {
  plan: PlanIR;
  changes: { affected: string[]; removed: string[] } | null;
  selected: ReadonlySet<string>;
  disabled: boolean;
  model: string | null;
  focused: string | null;
  onFocus: (key: string) => void;
  ui: StudioCopy;
  onSelect: (ids: string[], checked: boolean) => void;
  t: PropCopy;
};

export function AssetCheckbox({ label, selected, partial, disabled, onChange }: {
  label: string; selected: boolean; partial: boolean; disabled: boolean; onChange: (checked: boolean) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => { if (input.current) input.current.indeterminate = partial; }, [partial]);
  return <label className="pf-detail-asset-check">
    <input ref={input} type="checkbox" aria-label={label} checked={selected} disabled={disabled} onChange={event => onChange(event.target.checked)} />
  </label>;
}

export function VariantMatrix({ slots, selected, disabled, onSelect, t, ui }: {
  slots: PlanSlot[]; selected: Props["selected"]; disabled: boolean; onSelect: Props["onSelect"]; t: PropCopy; ui: StudioCopy;
}) {
  const directions = [...new Set(slots.flatMap(slot => slot.spec.variant.direction ? [slot.spec.variant.direction] : []))];
  const actions = [...new Set(slots.flatMap(slot => slot.spec.variant.action ? [slot.spec.variant.action] : []))];
  const byPair = new Map(slots.map(slot => [slot.spec.variant.action + ":" + slot.spec.variant.direction, slot]));
  const isMatrix = directions.length > 0 && actions.length > 0 && byPair.size === slots.length &&
    slots.every(slot => slot.spec.variant.direction && slot.spec.variant.action);
  const check = (slot: PlanSlot) => <input type="checkbox" aria-label={slot.spec.variant.label}
    checked={selected.has(slot.id)} disabled={disabled || !isRunnable(slot)} onChange={event => onSelect([slot.id], event.target.checked)} />;

  if (isMatrix) return <div className="pf-detail-matrix-scroll" role="region" aria-label={ui.variantSelection} tabIndex={directions.length > 4 ? 0 : undefined}>
    <table className="pf-detail-matrix">
      <thead><tr><th scope="col">{t.action}</th>{directions.map(direction => <th scope="col" key={direction}>
        {t.directions[direction as keyof typeof t.directions] ?? direction}</th>)}</tr></thead>
      <tbody>{actions.map(action => <tr key={action}>
        <th scope="row">{t.actions[action as keyof typeof t.actions] ?? action}</th>
        {directions.map(direction => {
          const slot = byPair.get(action + ":" + direction);
          return <td key={direction}>{slot ? <label title={slot.blockedBy.map(reason => t.blockers[reason]).join(" · ") || slot.spec.variant.label}>
            {check(slot)}
          </label> : <span aria-label={ui.noVariant}>—</span>}</td>;
        })}
      </tr>)}</tbody>
    </table>
    {slots.some(slot => !isRunnable(slot)) && <ul className="pf-detail-notes">
      {slots.filter(slot => !isRunnable(slot)).map(slot => <li key={slot.id}>
        {slot.spec.variant.label} · {slot.blockedBy.map(reason => t.blockers[reason]).join(" · ") || t.requirements[slot.requirement]}
      </li>)}
    </ul>}
  </div>;

  return <ul className="pf-detail-list">{slots.map(slot => <li key={slot.id}>
    <label className="pf-detail-row pf-detail-variant" data-selected={selected.has(slot.id)}>
      {check(slot)}
      <span className="pf-detail-row-text"><strong>{slot.spec.variant.label}</strong><small>
        {t.requirements[slot.requirement]} · {slot.spec.size} × {slot.spec.size} px
        {slot.spec.variant.stageDurationMs && ` · ${slot.spec.variant.stageDurationMs} ms`}
        {slot.requestedPixelEngine && ` · ${pixelEngineName(slot.requestedPixelEngine)}`}
        {slot.blockedBy.map(reason => ` · ${t.blockers[reason]}`)}
      </small></span>
      {slot.engine && <span className="metrics" title={slot.engine.version}>{pixelEngineName(slot.engine.id)}</span>}
    </label>
  </li>)}</ul>;
}

export function AssetPlanPanel({ plan, changes, selected, disabled, model, focused, onFocus, ui, onSelect, t }: Props) {
  const assets = plan.intent.assets.map(asset => ({ asset, slots: plan.slots.filter(slot => slot.spec.key === asset.key) }));
  const current = assets.find(({ asset }) => asset.key === focused) ?? assets[0];
  const selectedSlots = plan.slots.filter(slot => selected.has(slot.id));
  const slotById = new Map(plan.slots.map(slot => [slot.id, slot]));
  const dependencies = [...new Set(selectedSlots.flatMap(slot => slot.dependencies))];
  const palette = [...new Set((current?.slots ?? selectedSlots).flatMap(slot => slot.spec.palette.colors))];
  const totalAssets = new Set(selectedSlots.map(slot => slot.spec.key)).size;
  const size = current?.slots[0]?.spec.size;

  return <div className="pf-detail-grid" id="plan">
    <DetailPanel title={ui.assetPlan} icon="layers" id="plan-assets-title">
      <ul className="pf-detail-list">
        {assets.map(({ asset, slots }) => {
          const eligible = slots.filter(isRunnable).map(slot => slot.id);
          const checked = eligible.filter(id => selected.has(id)).length;
          return <li key={asset.key} className="pf-detail-row pf-detail-plan-row" data-selected={current?.asset.key === asset.key}>
            <AssetCheckbox selected={eligible.length > 0 && checked === eligible.length} partial={checked > 0 && checked < eligible.length}
              disabled={disabled || !eligible.length} label={`${t.selectAsset} · ${asset.name}`} onChange={value => onSelect(eligible, value)} />
            <button className="pf-detail-plan-focus" type="button" aria-pressed={current?.asset.key === asset.key} onClick={() => onFocus(asset.key)}>
              <AssetThumb icon={profileIcons[asset.profile]} />
              <span className="pf-detail-row-text"><strong>{asset.name}</strong><small>{t.profiles[asset.profile]} · {slots.length} {ui.variants}</small></span>
              <StudioIcon name="chevron-right" />
            </button>
          </li>;
        })}
      </ul>
      {!assets.length && <p>{ui.noPlan}</p>}
    </DetailPanel>
    <DetailPanel title={t.confirm} icon="grid" id="spec-title">
      {current && <>
        <div className="pf-detail-item-title"><AssetThumb icon={profileIcons[current.asset.profile]} /><div>
          <h3>{current.asset.name}</h3>
          <p>{size && `${size} × ${size} px · `}{t.profiles[current.asset.profile]}</p>
        </div></div>
        <p className="pf-detail-muted">{current.asset.description}</p>
        {current.asset.layout && <p className="metrics">{current.asset.layout.columns} × {current.asset.layout.rows} {t.mapCells}
          {current.asset.seed !== undefined && ` · ${t.mapSeed} ${current.asset.seed}`}</p>}
        {current.slots[0]?.spec.effect && <p className="metrics">
          {t.elements[current.slots[0].spec.effect.element]} · {t.intensities[current.slots[0].spec.effect.intensity ?? "medium"]}
        </p>}
        {current.slots.length ? <VariantMatrix slots={current.slots} selected={selected} disabled={disabled} onSelect={onSelect} t={t} ui={ui} />
          : <p>{ui.noVariant}</p>}
      </>}
      {palette.length > 0 && <div className="pf-detail-divider">
        <h3><StudioIcon name="palette" />{ui.projectPalette}</h3>
        <div className="pf-detail-palette">{palette.map(color => <span key={color} title={color} style={{ backgroundColor: color }} />)}</div>
      </div>}
    </DetailPanel>
    <DetailPanel title={ui.generationSummary} icon="info" id="plan-summary-title">
      <dl className="pf-detail-facts">
        <div><dt>{ui.selectedAssets}</dt><dd>{totalAssets}</dd></div>
        <div><dt>{ui.selectedVariants}</dt><dd>{selectedSlots.length}</dd></div>
        <div><dt>{t.models}</dt><dd>{plan.budget.maxModelRuns}</dd></div>
        {model && <div><dt>{ui.model}</dt><dd>{model}</dd></div>}
        <div><dt>{t.style}</dt><dd><code title={plan.styleRevisionId}>{plan.styleDigest.slice(0, 8)}</code></dd></div>
      </dl>
      {changes && <p className="metrics">{t.affected} {changes.affected.length} · {t.removed} {changes.removed.length}</p>}
      {dependencies.length > 0 && <div className="pf-detail-divider"><h3><StudioIcon name="link" />{ui.dependencies}</h3>
        <ul className="pf-detail-notes">{dependencies.map(id => {
          const slot = slotById.get(id);
          return <li key={id}>{slot ? `${slot.spec.name} · ${slot.spec.variant.label}` : id}</li>;
        })}</ul></div>}
      {plan.intent.questions.length > 0 && <div className="pf-detail-divider"><h3>{t.questions}</h3>
        <ul className="pf-detail-notes">{plan.intent.questions.map((question, index) => <li key={index}>{question}</li>)}</ul></div>}
    </DetailPanel>
  </div>;
}
