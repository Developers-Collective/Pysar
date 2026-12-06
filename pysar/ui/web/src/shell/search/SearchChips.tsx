import type { ComponentType, KeyboardEvent, ReactElement, RefObject } from "react";
import type { FilterKey, SearchChip } from "../../core/search/soundSearch";
import { SoundStateIcon } from "../../features/soundList/soundStates";
import {
  BankIcon,
  ClockIcon,
  FadersIcon,
  FolderIcon,
  HashIcon,
  type IconProps,
  KindIcon,
  SmallCloseIcon,
} from "../../ui/icons";
import { chipLabel as chipAriaLabel, removeChipLabel } from "../../ui/shellWords";
import styles from "./ArchiveSearch.module.css";
import { chipLabel, KIND_CODES, kindCode, type Named } from "./searchWords";

interface SearchChipsProps {
  chips: SearchChip[];
  disabled: boolean;
  chipButtons: RefObject<(HTMLButtonElement | null)[]>;
  input: RefObject<HTMLInputElement | null>;
  onEdit(chip: SearchChip): void;
  onRemove(chip: SearchChip): void;
}

/**
 * Show search filters as editable chips. Clicking a chip edits its text.
 * Delete or the remove button removes the chip.
 */
export function SearchChips({ chips, disabled, chipButtons, input, onEdit, onRemove }: SearchChipsProps): ReactElement {
  const keepButton = (index: number, element: HTMLButtonElement | null): void => {
    chipButtons.current[index] = element;
  };

  // Backspace and Delete remove the chip. The arrow keys move between the
  // chips, and right from the last chip into the text.
  const onChipKeyDown = (event: KeyboardEvent<HTMLButtonElement>, chip: SearchChip, index: number): void => {
    if (event.key === "Backspace" || event.key === "Delete") {
      event.preventDefault();
      onRemove(chip);
      const before = index > 0 ? chipButtons.current[index - 1] : null;
      const target = before ?? input.current;
      target?.focus();
      return;
    }

    if (event.key === "ArrowLeft") {
      event.preventDefault();
      if (index > 0) {
        chipButtons.current[index - 1]?.focus();
      }

      return;
    }

    if (event.key !== "ArrowRight") {
      return;
    }

    event.preventDefault();
    if (index + 1 < chips.length) {
      chipButtons.current[index + 1]?.focus();
      return;
    }

    input.current?.focus();
    input.current?.setSelectionRange(0, 0);
  };

  const removeChip = (chip: SearchChip): void => {
    onRemove(chip);
    input.current?.focus();
  };

  return (
    <span className={styles.chips} role="list" aria-label="Search filters">
      {chips.map((chip, index) => {
        const label = chipLabel(chip);

        return (
          <span
            key={`${chip.key}:${chip.value}`}
            className={styles.chip}
            data-key={chip.key}
            data-kind={kindCode(chip)}
            role="listitem"
          >
            <button
              ref={element => keepButton(index, element)}
              type="button"
              className={styles.chipBody}
              disabled={disabled}
              aria-label={chipAriaLabel(chip.key, label)}
              onClick={() => onEdit(chip)}
              onKeyDown={event => onChipKeyDown(event, chip, index)}
            >
              <span className={styles.chipIcon}>
                <ChipIcon chip={chip} />
              </span>
              <span className={styles.chipKey}>{chip.key}:</span>
              <span className={styles.chipValue}>{label}</span>
            </button>
            <button
              type="button"
              className={styles.chipRemove}
              tabIndex={-1}
              disabled={disabled}
              aria-label={removeChipLabel(chip.key, label)}
              title="Remove filter"
              onClick={() => removeChip(chip)}
            >
              <SmallCloseIcon />
            </button>
          </span>
        );
      })}
    </span>
  );
}

const KEY_ICONS: Record<Named | "id", ComponentType<IconProps>> = {
  player: FadersIcon,
  bank: BankIcon,
  group: FolderIcon,
  id: HashIcon,
};

/** Show the icon of a filter key, like the clock for is:. */
export function KeyIcon({ chipKey }: { chipKey: FilterKey }): ReactElement {
  if (chipKey === "is") {
    return <ClockIcon className={styles.keyIcon} />;
  }

  if (chipKey === "type") {
    return <KindIcon kind="SEQ" className={styles.keyIcon} />;
  }

  const Key = KEY_ICONS[chipKey];

  return <Key className={styles.keyIcon} />;
}

/** Show a chip's state or sound kind. Other chips show their key's icon. */
export function ChipIcon({ chip }: { chip: SearchChip }): ReactElement {
  if (chip.key === "is") {
    return <SoundStateIcon state={chip.value} size={12} />;
  }

  if (chip.key === "type") {
    return <KindIcon kind={KIND_CODES[chip.value]} className={styles.keyIcon} />;
  }

  return <KeyIcon chipKey={chip.key} />;
}
