import { useId } from "react";
import type { copy } from "./prop-copy";

export type CharacterMotion = { assetKey: string; direction: string; action: string };
type MotionOption = { id: string; motion?: CharacterMotion; artifact: { fileId: string } | null };

export function CharacterMotionPicker({ slots, motion, select, t }: {
  slots: MotionOption[];
  motion: CharacterMotion;
  select: (fileId: string) => void;
  t: (typeof copy)[keyof typeof copy];
}) {
  const id = useId();
  const group = slots.filter(slot => slot.motion?.assetKey === motion.assetKey);
  const available = group.filter(slot => slot.artifact);
  const actions = [...new Set(group.map(slot => slot.motion!.action))];
  const directions = [...new Set(group.filter(slot => slot.motion!.action === motion.action).map(slot => slot.motion!.direction))];
  const pick = (action: string, direction: string) => {
    const choices = available.filter(slot => slot.motion!.action === action);
    const next = choices.find(slot => slot.motion!.direction === direction) ?? choices[0];
    if (next?.artifact) select(next.artifact.fileId);
  };
  return (
    <div className="motion-picker">
      <div className="preview-option">
        <label htmlFor={`${id}-action`}>{t.action}</label>
        <select id={`${id}-action`} value={motion.action} onChange={event => pick(event.target.value, motion.direction)}>
          {actions.map(action => <option key={action} value={action} disabled={!available.some(slot => slot.motion!.action === action)}>
            {t.actions[action as keyof typeof t.actions] ?? action}
          </option>)}
        </select>
      </div>
      <div className="preview-option">
        <label htmlFor={`${id}-direction`}>{t.direction}</label>
        <select id={`${id}-direction`} value={motion.direction} onChange={event => pick(motion.action, event.target.value)}>
          {directions.map(direction => <option key={direction} value={direction}
            disabled={!available.some(slot => slot.motion!.action === motion.action && slot.motion!.direction === direction)}>
            {t.directions[direction as keyof typeof t.directions] ?? direction}
          </option>)}
        </select>
      </div>
      <span className="metrics">{t.coverage} {available.length}/{group.length}</span>
    </div>
  );
}
