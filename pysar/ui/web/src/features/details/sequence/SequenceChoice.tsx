import { type ReactNode } from "react";
import seq from "./SequenceView.module.css";

/**
 * A select with a label that sits above or beside it, depending on room.
 *
 * Leave out label when the section heading already names the select. Pass
 * aria then to name the select for screen readers.
 */
export function Choice({
  label,
  aria,
  value,
  changed,
  busy,
  hint,
  onChange,
  children,
}: {
  label?: string;
  aria?: string;
  value: string;
  changed: boolean;
  busy: boolean;
  hint: string;
  onChange(value: string): void;
  children: ReactNode;
}) {
  return (
    <label className={seq.choice} data-changed={changed || undefined} title={hint}>
      {label && <span className={seq.choiceLabel}>{label}</span>}
      <select aria-label={aria ?? label} value={value} disabled={busy} onChange={event => onChange(event.target.value)}>
        {children}
      </select>
    </label>
  );
}
