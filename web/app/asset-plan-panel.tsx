import type { AssetProfileId, PlanIR, PlanSlot } from "../../src/contracts/asset-plan";
import type { copy } from "./prop-copy";
import type { StudioCopy } from "./studio-copy";
import Link from "next/link";
import { StudioIcon } from "./studio-shell";

export function isRunnable(slot: PlanSlot) {
  return slot.requirement !== "excluded" && slot.blockedBy.length === 0 && slot.engine !== null;
}

type Props = {
  plan: PlanIR;
  changes: { affected: string[]; removed: string[] } | null;
  selected: ReadonlySet<string>;
  disabled: boolean;
  submitting: boolean;
  model: string | null;
  ui: StudioCopy;
  editBriefUrl: string;
  onSelect: (ids: string[], checked: boolean) => void;
  onGenerate: () => void;
  t: (typeof copy)[keyof typeof copy];
};

export function AssetPlanPanel({ plan, changes, selected, disabled, submitting, model, ui, editBriefUrl, onSelect, onGenerate, t }: Props) {
  const available = plan.slots.filter(isRunnable);
  const categories = [...new Set(plan.intent.assets.map(asset => asset.profile))];

  function selectButton(slots: PlanSlot[], select: string, clear: string) {
    const ids = slots.filter(isRunnable).map(slot => slot.id);
    const isSelected = ids.every(id => selected.has(id));
    return <button type="button" className="outline scope-button" disabled={disabled || !ids.length}
      onClick={() => onSelect(ids, !isSelected)}>{isSelected && ids.length ? clear : select}</button>;
  }

  function renderCategory(profile: AssetProfileId) {
    const assets = plan.intent.assets.filter(asset => asset.profile === profile);
    return (
      <section className="plan-category" key={profile}>
        <div className="plan-heading">
          <h3>{t.profiles[profile]}</h3>
          {assets.length > 1 && selectButton(available.filter(slot => slot.spec.profile === profile), t.selectScope, t.clearScope)}
        </div>
        {assets.map(asset => {
          const slots = plan.slots.filter(slot => slot.spec.key === asset.key);
          const effect = slots[0]?.spec.effect;
          const direction = slots[0]?.spec.variant.direction as keyof typeof t.directions | undefined;
          return (
            <fieldset key={asset.key} className="plan-asset">
              <legend>{asset.name}</legend>
              <p>{asset.description}</p>
              {asset.layout && <p className="metrics">
                {asset.layout.columns} × {asset.layout.rows} {t.mapCells}{asset.seed !== undefined && ` · ${t.mapSeed} ${asset.seed}`}
              </p>}
              {effect && <p className="metrics">
                {t.elements[effect.element]} · {t.intensities[effect.intensity ?? "medium"]} · {direction ? t.directions[direction] : t.fixedView}
              </p>}
              {slots.length > 1 && selectButton(slots, t.selectAsset, t.clearAsset)}
              <ul className="plan-slots">
                {slots.map(slot => (
                  <li key={slot.id}>
                    <label className="variant-label">
                      <input type="checkbox" checked={selected.has(slot.id)} disabled={disabled || !isRunnable(slot)}
                        onChange={event => onSelect([slot.id], event.target.checked)} />
                      <span>
                        <span>{slot.spec.variant.label}</span>
                        <small>{t.requirements[slot.requirement]} · {slot.spec.size} × {slot.spec.size} px
                          {slot.spec.variant.stageDurationMs && ` · ${slot.spec.variant.stageDurationMs} ms`}
                          {slot.blockedBy.map(reason => ` · ${t.blockers[reason]}`)}</small>
                      </span>
                      {slot.engine && <span className="pf-engine" title={`${ui.engine} · ${slot.engine.version}`}>{slot.engine.id}</span>}
                    </label>
                  </li>
                ))}
              </ul>
            </fieldset>
          );
        })}
      </section>
    );
  }

  return (
    <section className="confirmation pf-studio-panel" id="plan" aria-labelledby="spec-title">
      <div className="pf-stage-heading">
        <div><h2 id="spec-title">{t.confirm}</h2><p>{ui.planScope}</p></div>
        <Link className="outline" href={editBriefUrl}>{ui.editBrief}</Link>
      </div>
      <p className="pf-plan-summary">{plan.intent.summary}</p>
      <div className="pf-plan-actions">
        <p>{t.selected} <strong>{selected.size}</strong> / {available.length} {t.available}</p>
        <button type="button" className="primary" onClick={onGenerate} disabled={disabled || !selected.size}>
          <StudioIcon name="layers" />{submitting ? t.sending : t.generate}
        </button>
      </div>
      {plan.intent.questions.length > 0 && (
        <div className="pf-plan-questions"><strong>{t.questions}</strong><ul className="issues">{plan.intent.questions.map((question, index) => <li key={index}>{question}</li>)}</ul></div>
      )}
      <div className="plan-categories" aria-label={t.scope}>{categories.map(renderCategory)}</div>
      <details className="pf-plan-details">
        <summary>{ui.planDetails}</summary>
        <p className="metrics">{model && `${model} · `}{t.style} <code title={plan.styleRevisionId}>{plan.styleDigest.slice(0, 8)}</code> · {t.models} {plan.budget.maxModelRuns}</p>
        {changes && <p className="metrics">{t.affected} {changes.affected.length} · {t.removed} {changes.removed.length}</p>}
        <div className="examples" aria-label={t.color}>
          <span>{t.color}</span>
          {[...new Set(plan.slots.filter(slot => selected.has(slot.id)).flatMap(slot => slot.spec.palette.colors))].map(color =>
            <span key={color} title={color} aria-label={color} className="color-swatch" style={{ backgroundColor: color }} />)}
        </div>
      </details>
    </section>
  );
}
