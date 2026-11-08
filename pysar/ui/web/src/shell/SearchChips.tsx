import type { ComponentType, RefObject } from "react";
import type { SoundStateName } from "../../shared/archives";
import { BankIcon, ClockIcon, FolderIcon, HashIcon, KindIcon, SmallCloseIcon, SpeakerIcon, type IconProps } from "../icons";
import type { FilterKey, KindValue, SearchChip } from "../sounds/soundSearch";
import { SoundStateIcon } from "../sounds/soundStates";
import { chipLabel, KIND_CODES, type Named } from "./archiveSearchModel";
import styles from "./ArchiveSearch.module.css";

/** The search's filter chips (ArchiveSearch.tsx). Clicking one edits it as text. Delete or ✕ removes it. */
export function SearchChips({ chips, disabled, chipButtons, input, onEdit, onRemove }: {
  chips: SearchChip[]; disabled: boolean; chipButtons: RefObject<(HTMLButtonElement | null)[]>; input: RefObject<HTMLInputElement | null>;
  onEdit(chip: SearchChip): void; onRemove(chip: SearchChip): void;
}) {
  return <span className={styles.chips} role="list" aria-label="Search filters">
    {chips.map((chip, index) => <span key={`${chip.key}:${chip.value}`} className={styles.chip} data-key={chip.key}
      data-kind={chip.key === "type" ? KIND_CODES[chip.value as KindValue] : undefined} role="listitem">
      <button ref={element => { chipButtons.current[index] = element; }} type="button" className={styles.chipBody} disabled={disabled}
        aria-label={`Filter ${chip.key}: ${chipLabel(chip)}. Press to change it, Delete to remove it`}
        onClick={() => onEdit(chip)}
        onKeyDown={(event) => {
          const next = (at: number) => at < 0 ? null : at < chips.length ? chipButtons.current[at] : input.current;
          if (event.key === "Backspace" || event.key === "Delete") {
            event.preventDefault();
            onRemove(chip);
            (next(index > 0 ? index - 1 : chips.length) ?? input.current)?.focus();
          } else if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
            event.preventDefault();
            next(index + (event.key === "ArrowLeft" ? -1 : 1))?.focus();
            if (event.key === "ArrowRight" && index + 1 >= chips.length) input.current?.setSelectionRange(0, 0);
          }
        }}>
        <ChipIcon chip={chip} />
        <span className={styles.chipKey}>{chip.key}:</span>
        <span className={styles.chipValue}>{chipLabel(chip)}</span>
      </button>
      <button type="button" className={styles.chipRemove} tabIndex={-1} disabled={disabled} aria-label={`Remove the filter ${chip.key}: ${chipLabel(chip)}`}
        title="Remove filter" onClick={() => { onRemove(chip); input.current?.focus(); }}>
        <SmallCloseIcon />
      </button>
    </span>)}
  </span>;
}

const KEY_ICONS: Record<Named | "id", ComponentType<IconProps>> = { player: SpeakerIcon, bank: BankIcon, group: FolderIcon, id: HashIcon };

export function KeyIcon({ chipKey, value }: { chipKey: FilterKey; value?: string }) {
  if (chipKey === "is") return value ? <SoundStateIcon state={value as SoundStateName} size={12} />
    : <ClockIcon className={styles.keyIcon} />;
  if (chipKey === "type") return <KindIcon kind={value ? KIND_CODES[value as KindValue] : "SEQ"} className={styles.keyIcon} />;
  const Key = KEY_ICONS[chipKey];
  return <Key className={styles.keyIcon} />;
}

function ChipIcon({ chip }: { chip: SearchChip }) {
  return <span className={styles.chipIcon}><KeyIcon chipKey={chip.key} value={chip.value} /></span>;
}
