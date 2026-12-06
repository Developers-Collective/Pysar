import { useId } from "react";
import wave from "../details/wave/WaveView.module.css";
import styles from "./BankInspector.module.css";
import { INTERPOLATIONS } from "./bankRegionFields";
import { INTERPOLATION_TITLE } from "./banksWords";
import { PopupSelect } from "./PopupSelect";

const CHOICES = INTERPOLATIONS.map((name, index) => [index, name] as const);

/**
 * The region form's Interpolation row: a pop-up button with the ways that
 * the console resamples a wave. value is the picked interpolation's index
 * into INTERPOLATIONS as text, or "" while the picked regions differ.
 *
 * changed puts the mark of an unapplied change after the label.
 */
export function InterpolationRow({
  value,
  changed,
  disabled,
  onPick,
}: {
  value: string;
  changed: boolean;
  disabled: boolean;
  onPick(value: string): void;
}) {
  const labelId = useId();

  return (
    <div className={styles.field} title={INTERPOLATION_TITLE}>
      <span id={labelId} className={changed ? wave.changed : undefined}>
        Interpolation
      </span>
      <PopupSelect
        name="Interpolation"
        labelId={labelId}
        value={value === "" ? null : Number(value)}
        choices={CHOICES}
        placeholder="Mixed"
        disabled={disabled}
        className={styles.fit}
        onChange={index => onPick(String(index))}
      />
    </div>
  );
}
