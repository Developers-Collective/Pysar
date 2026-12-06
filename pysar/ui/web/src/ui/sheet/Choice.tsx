import { type KeyboardEvent, type ReactElement, useEffect, useRef } from "react";
import styles from "./ExportOptions.module.css";
import kit from "./Sheet.module.css";

/** One option of a Choice. A reason disables the option and is its tooltip. */
export interface ChoiceOption<T extends string> {
  value: T;
  label: string;
  reason?: string | null;
}

const STEPS: Readonly<Record<string, number>> = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 };

interface ChoiceProps<T extends string> {
  id: string;
  value: T;
  options: readonly ChoiceOption<T>[];
  disabled?: boolean;
  autoFocus?: boolean;
  className?: string;
  onChange(value: T): void;
}

/**
 * Show a sheet form's options side by side as a radio group, like a macOS
 * segmented control. The label with the ID `${id}-label` names the group.
 *
 * The arrow keys move to the next option that has no reason. Pass className
 * to give the group another width than the form's other controls. Pass
 * autoFocus to focus the checked option as the choice mounts.
 */
export function Choice<T extends string>({
  id,
  value,
  options,
  disabled = false,
  autoFocus = false,
  className = styles.control,
  onChange,
}: ChoiceProps<T>): ReactElement {
  const group = useRef<HTMLDivElement>(null);

  // A value that matches no option counts as the first option.
  const checked = options.findIndex(option => option.value === value);
  const index = Math.max(0, checked);

  // Each option gets an equal share of the group's width less its 4px of
  // padding. The thumb slides under the checked option.
  const count = options.length;
  const columns = { gridTemplateColumns: `repeat(${count}, minmax(0, 1fr))` };
  const thumb = { width: `calc(${100 / count}% - ${4 / count}px)`, translate: `${index * 100}% 0` };

  useEffect(() => {
    if (autoFocus) {
      group.current?.querySelector<HTMLElement>('[aria-checked="true"]')?.focus();
    }
  }, [autoFocus]);

  function onKey(event: KeyboardEvent<HTMLDivElement>): void {
    const step = STEPS[event.key];
    if (!step || disabled) {
      return;
    }

    event.preventDefault();

    const next = nextOpen(options, index, step);
    if (!next) {
      return;
    }

    onChange(next.value);
    event.currentTarget.querySelector<HTMLElement>(`[data-value="${next.value}"]`)?.focus();
  }

  return (
    <div
      ref={group}
      id={id}
      role="radiogroup"
      aria-labelledby={`${id}-label`}
      aria-disabled={disabled || undefined}
      className={`${kit.segmented} ${styles.choice} ${className}`}
      style={columns}
      onKeyDown={onKey}
    >
      <span className={kit.thumb} style={thumb} />
      {options.map(option => (
        <button
          key={option.value}
          type="button"
          role="radio"
          data-value={option.value}
          aria-checked={option.value === value}
          tabIndex={option.value === value ? 0 : -1}
          disabled={disabled || Boolean(option.reason)}
          title={option.reason ?? undefined}
          onClick={() => onChange(option.value)}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

/** Return the next option in step's direction that has no reason. */
function nextOpen<T extends string>(
  options: readonly ChoiceOption<T>[],
  index: number,
  step: number,
): ChoiceOption<T> | null {
  const count = options.length;
  for (let moved = 1; moved < count; moved++) {
    // Wrap around at both ends. Adding count keeps % from going negative.
    const at = (((index + step * moved) % count) + count) % count;
    const option = options[at];
    if (option && !option.reason) {
      return option;
    }
  }

  return null;
}
