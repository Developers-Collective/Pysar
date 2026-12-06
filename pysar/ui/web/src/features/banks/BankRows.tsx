import type { KeyboardEvent } from "react";
import type { BankProgram, BankRow, BankWave, InstrumentFile } from "../../../shared/banks";
import buttons from "../../ui/Button.module.css";
import { WarningIcon } from "../../ui/icons";
import programs from "./BankPrograms.module.css";
import styles from "./BanksView.module.css";
import { programRowText, programRowTitle } from "./bankRegionWords";
import { waveArchivesTitle } from "./banksModel";
import {
  IMPORT_PRESET_TITLE,
  NO_PRESETS,
  presetLabel,
  presetMeta,
  presetsLabel,
  programsLabel,
  unnamedTitle,
  unreadableLabel,
} from "./banksWords";

/** A point in the window in px, where a right-click opened a menu. */
export interface MenuPoint {
  x: number;
  y: number;
}

/**
 * A bank's row in the bank list. Focus or a click selects the bank, and a
 * right-click asks for its menu. In ID order the row drags to another place.
 */
export function BankListRow({
  row,
  selected,
  focusable,
  drop,
  dragging,
  onSelect,
  onMenu,
  onKey,
}: {
  row: BankRow;
  selected: boolean;
  focusable: boolean;

  /** The side where a dragged bank would go, while one is dragged here. */
  drop: "before" | "after" | undefined;

  /** Whether this row is the one being dragged. */
  dragging: boolean;
  onSelect(): void;
  onMenu(at: MenuPoint): void;

  /** Run the row's own keys, like F2 to rename the bank. */
  onKey(event: KeyboardEvent): void;
}) {
  return (
    <div
      className={styles.bank}
      role="option"
      aria-selected={selected}
      data-bank-row=""
      data-error={row.error ? true : undefined}
      data-drop={drop}
      data-dragging={dragging || undefined}
      tabIndex={focusable ? 0 : -1}
      onKeyDown={onKey}
      onFocus={onSelect}
      onClick={onSelect}
      onContextMenu={event => {
        event.preventDefault();
        onMenu({ x: event.clientX, y: event.clientY });
      }}
      title={waveArchivesTitle(row.waveArchives)}
    >
      <span className={styles.bankId}>{row.index}</span>
      <span
        className={styles.bankName}
        data-unnamed={!row.named || undefined}
        title={row.named ? row.name : unnamedTitle(row.name)}
      >
        {row.name}
      </span>
      {row.error ? (
        <span className={styles.warning} title={row.error} aria-label={unreadableLabel(row.error)}>
          <WarningIcon />
        </span>
      ) : (
        <span className={styles.bankCount} title={programsLabel(row.programs ?? 0)}>
          {row.programs ?? "–"}
        </span>
      )}
    </div>
  );
}

/**
 * The presets of a DLS file or a SoundFont. A click on a preset imports it as
 * a program.
 */
export function PresetPicker({
  file,
  onImport,
  onClose,
}: {
  file: Extract<InstrumentFile, { token: string }>;
  onImport(preset: number): void;
  onClose(): void;
}) {
  return (
    <section
      className={programs.presets}
      aria-label={presetsLabel(file.file)}
      onKeyDown={event => {
        if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          onClose();
        }
      }}
    >
      <header>
        <span>
          Presets: <strong>{file.file}</strong>
        </span>
        <button type="button" className={`${buttons.button} ${buttons.sm}`} onClick={onClose}>
          Done
        </button>
      </header>
      {file.presets.length ? (
        <ul>
          {file.presets.map(preset => (
            <li key={preset.index}>
              <button type="button" onClick={() => onImport(preset.index)} title={IMPORT_PRESET_TITLE}>
                <span className={programs.presetName}>{preset.name || presetLabel(preset.index)}</span>
                <span className={programs.presetMeta}>{presetMeta(preset.bank, preset.program, preset.regions)}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className={styles.status}>{NO_PRESETS}</p>
      )}
    </section>
  );
}

/**
 * A program's row in the program list, on one line: its number, what it
 * plays and how many regions it has when that's more than one. Its tooltip
 * describes the program in full. Focus or a click selects the program, and a
 * right-click asks for its menu.
 */
export function ProgramRow({
  program,
  waves,
  selected,
  unused,
  dropAfter,
  onSelect,
  onMenu,
}: {
  program: BankProgram;
  waves: ReadonlyMap<number, BankWave>;
  selected: boolean;

  /** No sequence using the bank plays this program. */
  unused: boolean;

  /** Dropped WAVs would be inserted after this program. */
  dropAfter: boolean;
  onSelect(): void;
  onMenu(at: MenuPoint): void;
}) {
  const count = program.regions.length;

  return (
    <div
      className={programs.program}
      role="option"
      aria-selected={selected}
      data-program-row=""
      data-number={program.number}
      data-unused={unused || undefined}
      data-drop-after={dropAfter || undefined}
      tabIndex={selected ? 0 : -1}
      title={programRowTitle(program, unused)}
      onFocus={onSelect}
      onClick={onSelect}
      onContextMenu={event => {
        event.preventDefault();
        onMenu({ x: event.clientX, y: event.clientY });
      }}
    >
      <span className={programs.programNumber}>{program.number}</span>
      <span className={programs.programName}>{programRowText(program, waves)}</span>
      {count > 1 && <span className={programs.programCount}>{count}</span>}
    </div>
  );
}
