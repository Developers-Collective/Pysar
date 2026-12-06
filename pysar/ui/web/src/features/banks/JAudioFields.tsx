import { useId, useState } from "react";
import { clamp } from "../../core/common";
import styles from "./JAudioInstrument.module.css";
import { float32, parsed } from "./jaudioModel";
import { PopupSelect } from "./PopupSelect";

export { clamp };

export const plain = (value: number) => String(Number(value.toPrecision(6)));

export const floatOf = (text: string) => float32(parsed(text));

/**
 * A text field for a stored number. show turns the number into the field's
 * text, often in other units. read turns typed text back, or returns null.
 * Typed text that read accepts takes effect at once. Leaving the field shows
 * the stored value that the text became.
 */
export function NumberField({
  label,
  value,
  show,
  read,
  onChange,
  disabled,
  hint,
  unit,
}: {
  label: string;
  value: number;
  show(value: number): string;
  read(text: string): number | null;
  onChange(value: number): void;
  disabled?: boolean;
  hint?: string;
  unit?: string;
}) {
  const [text, setText] = useState<string | null>(null);
  const shown = text ?? show(value);
  return (
    <label className={styles.field} title={hint}>
      <span>{label}</span>
      <span className={styles.input}>
        <input
          type="text"
          inputMode="decimal"
          value={shown}
          disabled={disabled}
          spellCheck={false}
          autoComplete="off"
          aria-label={label}
          aria-invalid={(text !== null && read(text) === null) || undefined}
          onChange={event => {
            setText(event.target.value);
            const next = read(event.target.value);
            if (next !== null) {
              onChange(next);
            }
          }}
          onBlur={() => setText(null)}
          onKeyDown={event => {
            if (event.key === "Enter" && !event.metaKey && !event.ctrlKey) {
              event.preventDefault();
              event.currentTarget.blur();
            }
          }}
        />
        {unit && <span className={styles.unit}>{unit}</span>}
      </span>
    </label>
  );
}

/**
 * A label with a pop-up button for a stored value. A value that isn't one of
 * options shows as itself.
 *
 * Pass name when the label says little on its own, like "Then". It replaces
 * the label as the button's accessible name, like "Attack end".
 */
export function Choice<T extends number | string>({
  label,
  name,
  value,
  options,
  onChange,
  disabled,
  hint,
}: {
  label: string;
  name?: string;
  value: T;
  options: readonly (readonly [T, string])[];
  onChange(value: T): void;
  disabled?: boolean;
  hint?: string;
}) {
  const labelId = useId();

  return (
    <div className={styles.field} title={hint}>
      <span id={labelId}>{label}</span>
      <PopupSelect
        name={name ?? label}
        labelId={name ? undefined : labelId}
        value={value}
        choices={options}
        disabled={disabled}
        onChange={onChange}
      />
    </div>
  );
}
