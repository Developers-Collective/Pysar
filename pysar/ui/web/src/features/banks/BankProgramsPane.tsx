import { type MouseEvent as ReactMouseEvent, useCallback, useRef, useState } from "react";
import type { BankDetails, BankProgram, BankUsage, BankWave } from "../../../shared/banks";
import { audioExtensions } from "../../core/audioFiles";
import { useFileDrop } from "../../core/drops/fileDrops";
import { BankIcon, PlusIcon } from "../../ui/icons";
import { ContextMenu } from "../../ui/menus/ContextMenu";
import type { Anchor } from "../../ui/menus/menuModel";
import { EmptyState, moveBetweenRows } from "../../ui/panel/PanelParts";
import panel from "../../ui/panel/panel.module.css";
import { ResizableColumn } from "../../ui/panel/ResizableColumn";
import styles from "./BankPrograms.module.css";
import { type MenuPoint, ProgramRow } from "./BankRows";
import view from "./BanksView.module.css";
import { addMenuItems, programMenuItems } from "./bankMenus";
import {
  IMPORT_INSTRUMENTS,
  IMPORT_INSTRUMENTS_TITLE,
  NO_PROGRAMS,
  PROGRAMS_FROM_AUDIO,
  PROGRAMS_FROM_AUDIO_TITLE,
  pasteFrom,
} from "./banksWords";
import { programUnused } from "./bankUsageModel";
import type { BankActions } from "./useBankActions";

/** Program number after the row under point, or undefined when off the list. */
function programAfter(point: { x: number; y: number }): number | undefined {
  const under = document.elementFromPoint(point.x, point.y)?.closest<HTMLElement>("[data-program-row]");

  return under?.dataset.number ? Number(under.dataset.number) + 1 : undefined;
}

function splitDroppedFiles(paths: readonly string[]): { instruments: string[]; wavs: string[] } {
  const instruments = paths.filter(path => /\.(dls|sf2)$/i.test(path));
  const wavs = paths.filter(path => !instruments.includes(path));

  return { instruments, wavs };
}

/**
 * The picked bank's programs, in the column beside the bank list.
 *
 * It owns the Add menu, each program's right-click menu and file drops onto
 * the program rows. A click or the keys pick a program with onPick, and
 * Delete removes the picked one. A right-click selects the program with
 * onSelect. That never plays it.
 */
export function BankProgramsPane({
  archiveId,
  programs,
  playing,
  waves,
  usage,
  current,
  stale,
  editable,
  ready,
  actions,
  onPick,
  onSelect,
  onPlay,
}: {
  archiveId: string;
  programs: readonly BankProgram[];
  playing: BankProgram | null;
  waves: ReadonlyMap<number, BankWave>;
  usage: BankUsage | null;
  current: boolean;
  stale: true | undefined;
  editable: boolean;
  ready: BankDetails | null;
  actions: BankActions;
  onPick(programNumber: number): void;
  onSelect(programNumber: number): void;

  /** Play a program's middle region briefly, for its menu's Play. */
  onPlay(program: BankProgram): void;
}) {
  const [menuAt, setMenuAt] = useState<Anchor | null>(null);
  const [programMenu, setProgramMenu] = useState<{ number: number; at: MenuPoint } | null>(null);
  const menuProgram = programMenu && programs.find(each => each.number === programMenu.number);
  const boxRef = useRef<HTMLDivElement | null>(null);
  const listId = `programs-${archiveId}`;

  // Accept both audio files and DLS/SoundFont banks because Windows can report
  // instrument banks as audio files during dragover.
  const drop = useFileDrop<HTMLDivElement>(
    (paths, point) => {
      const { instruments, wavs } = splitDroppedFiles(paths);
      if (instruments.length && ready?.canImport) {
        actions.readPresets(instruments.slice(0, 1));
      }

      if (wavs.length) {
        actions.addWavePrograms(wavs, programAfter(point));
      }
    },
    { extensions: [...audioExtensions(), ".dls", ".sf2"], disabled: !editable },
  );

  const dropAfter = drop.over && drop.certain && drop.point ? programAfter(drop.point) : undefined;
  const dropRef = drop.ref;
  const listRef = useCallback(
    (element: HTMLDivElement | null) => {
      boxRef.current = element;
      dropRef(element);
    },
    [dropRef],
  );

  const openAddMenu = (event: ReactMouseEvent<HTMLButtonElement>): void => {
    const rect = event.currentTarget.getBoundingClientRect();
    setMenuAt({ x: rect.left, y: rect.bottom + 4, above: rect.top - 4 });
  };

  return (
    <ResizableColumn archiveId={archiveId} title="Programs" controls={listId} className={styles.programsColumn}>
      <section className={styles.programsSection} aria-label="Programs">
        <div className={styles.programsBar}>
          <span>
            Programs <span className={styles.barCount}>{programs.length}</span>
          </span>
          {editable && (
            <button
              type="button"
              className={view.iconButton}
              aria-label="Add programs"
              aria-haspopup="menu"
              aria-expanded={menuAt !== null}
              title="Add programs"
              onClick={openAddMenu}
            >
              <PlusIcon aria-hidden="true" />
            </button>
          )}
        </div>

        {programs.length > 0 && (
          <div
            ref={listRef}
            id={listId}
            className={styles.programs}
            role="listbox"
            aria-label="Programs"
            data-stale={stale}
            inert={stale}
            data-drop={drop.over || undefined}
            onKeyDown={event => {
              // Delete removes the selected program. That's the focused row.
              const plain = !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey;
              if (plain && (event.key === "Delete" || event.key === "Backspace") && actions.commands) {
                event.preventDefault();
                void actions.commands.removeProgram();
                return;
              }

              moveBetweenRows(event, boxRef.current, "[data-program-row]");
            }}
          >
            {programs.map(each => (
              <ProgramRow
                key={each.number}
                program={each}
                waves={waves}
                selected={each.number === playing?.number}
                unused={current && programUnused(usage, each)}
                dropAfter={dropAfter === each.number + 1}
                onSelect={() => onPick(each.number)}
                onMenu={at => {
                  onSelect(each.number);
                  setProgramMenu({ number: each.number, at });
                }}
              />
            ))}
          </div>
        )}

        {menuAt && (
          <ContextMenu
            x={menuAt.x}
            y={menuAt.y}
            above={menuAt.above}
            label="Add programs"
            items={addMenuItems(actions.clipboard, {
              addProgram: actions.addProgram,
              addWavePrograms: actions.addWavePrograms,
              readPresets: actions.readPresets,
              pastePrograms: actions.pastePrograms,
            })}
            onClose={() => setMenuAt(null)}
          />
        )}
        {programMenu && menuProgram && ready && (
          <ContextMenu
            x={programMenu.at.x}
            y={programMenu.at.y}
            label="Program"
            items={programMenuItems({
              program: menuProgram,
              details: ready,
              commands: actions.commands,
              clipboard: actions.clipboard,
              run: {
                play: () => onPlay(menuProgram),
                pastePrograms: actions.pastePrograms,
                exportPrograms: actions.exportPrograms,
              },
            })}
            onClose={() => setProgramMenu(null)}
          />
        )}
      </section>
    </ResizableColumn>
  );
}

/**
 * The empty bank: what fills it, as buttons of the same weight, and a drop
 * target for the same files.
 *
 * Import instruments takes a DLS file or SoundFont and shows only where the
 * bank can take one. Programs from audio makes a program from each audio
 * file. Paste shows while the clipboard holds programs.
 */
export function EmptyBankPrograms({
  editable,
  ready,
  actions,
}: {
  editable: boolean;
  ready: BankDetails | null;
  actions: BankActions;
}) {
  const drop = useFileDrop<HTMLDivElement>(
    paths => {
      const { instruments, wavs } = splitDroppedFiles(paths);
      if (instruments.length && ready?.canImport) {
        actions.readPresets(instruments.slice(0, 1));
      }

      if (wavs.length) {
        actions.addWavePrograms(wavs);
      }
    },
    { extensions: [...audioExtensions(), ".dls", ".sf2"], disabled: !editable },
  );

  return (
    <div ref={drop.ref} className={styles.emptyDrop} data-drop={drop.over || undefined}>
      <EmptyState icon={<BankIcon />} title="No instruments">
        {editable && (
          <>
            {NO_PROGRAMS}
            <p className={styles.emptyActions}>
              {ready?.canImport && (
                <FillButton
                  label={IMPORT_INSTRUMENTS}
                  title={IMPORT_INSTRUMENTS_TITLE}
                  disabled={actions.busy}
                  onClick={() => void actions.importSoundFont()}
                />
              )}
              <FillButton
                label={PROGRAMS_FROM_AUDIO}
                title={PROGRAMS_FROM_AUDIO_TITLE}
                onClick={() => actions.addWavePrograms()}
              />
              {actions.clipboard && (
                <FillButton
                  label={pasteFrom(actions.clipboard.source)}
                  onClick={() => void actions.pastePrograms(null)}
                />
              )}
            </p>
          </>
        )}
      </EmptyState>
    </div>
  );
}

/** One of the empty bank's buttons. They share one size and weight. */
function FillButton({
  label,
  title,
  disabled,
  onClick,
}: {
  label: string;
  title?: string;
  disabled?: boolean;
  onClick(): void;
}) {
  return (
    <button type="button" className={panel.button} data-small="" title={title} disabled={disabled} onClick={onClick}>
      {label}
    </button>
  );
}
