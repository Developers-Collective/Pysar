// Context-menu builders for a bank's and a program's right-click menus and
// the programs list's Add button. The Program actions menu in the program's
// Details comes from here too.

import type { BankClipboard, BankDetails, BankProgram, BankRow } from "../../../shared/banks";
import { commandSpec, currentPlatform, shortcutText } from "../../core/commands/commandTable";
import type { ContextMenuItem } from "../../ui/menus/ContextMenu";
import type { BankCommands } from "./bankInspectorModel";
import { firstFreeProgram, nextKey } from "./banksModel";
import {
  ADD_KEYS_TITLE,
  COPY_PROGRAM_TITLE,
  DELETE_PROGRAM_TITLE,
  duplicateToLabel,
  IMPORT_INSTRUMENTS,
  MOVE_PROGRAM_TITLE,
  PROGRAMS_FROM_AUDIO,
} from "./banksWords";

const copyKeys = () => shortcutText(commandSpec("edit.copy"), currentPlatform());
const pasteKeys = () => shortcutText(commandSpec("edit.paste"), currentPlatform());

/**
 * Build the bank's Export and Import instruments items for its right-click
 * menu. They match the toolbar's buttons.
 */
function bankMenuItems(
  ready: BankDetails | null,
  busy: boolean,
  run: {
    exportBank(): Promise<unknown>;
    importSoundFont(): Promise<unknown>;
  },
): ContextMenuItem[] {
  return [
    {
      title: "Export…",
      enabled: !busy && Boolean(ready) && !ready?.error,
      run: () => void run.exportBank(),
    },
    {
      title: IMPORT_INSTRUMENTS,
      enabled: !busy && Boolean(ready?.canImport),
      run: () => void run.importSoundFont(),
    },
  ];
}

/**
 * Build items for a bank's right-click menu in the bank list: the bank
 * actions, then Show sounds for a named bank that sounds play.
 */
export function bankRowMenuItems(
  ready: BankDetails | null,
  row: BankRow,
  busy: boolean,
  run: {
    exportBank(): Promise<unknown>;
    importSoundFont(): Promise<unknown>;
    showSounds(): void;
  },
): ContextMenuItem[] {
  const items = bankMenuItems(ready, busy, run);
  if (row.named && row.sounds > 0) {
    items.push({ separator: true }, { title: "Show sounds", run: run.showSounds });
  }

  return items;
}

/**
 * Build items for a program's right-click menu. Pick the program before the
 * menu opens, since commands act on the picked program. commands is null
 * while the bank can't be changed. Only Play and Export are offered then.
 */
export function programMenuItems({
  program,
  details,
  commands,
  clipboard,
  run,
}: {
  program: BankProgram;
  details: BankDetails;
  commands: BankCommands | null;
  clipboard: BankClipboard | null;
  run: {
    /** Play the program's middle region briefly. */
    play(): void;
    pastePrograms(at: number): Promise<unknown>;
    exportPrograms(programs: number[]): Promise<unknown>;
  };
}): ContextMenuItem[] {
  const items: ContextMenuItem[] = [
    { title: "Play", enabled: program.regions.length > 0, run: run.play },
    { separator: true },
  ];
  if (commands) {
    const free = firstFreeProgram(details, program);
    const taken = details.programs.some(each => each.number === free);
    items.push(
      { title: "Copy program", run: commands.copyProgram },
      { title: duplicateToLabel(free), enabled: !taken, run: () => void commands.moveProgram(free, true) },
      {
        title: "Paste",
        shortcut: pasteKeys(),
        enabled: Boolean(clipboard),
        run: () => void run.pastePrograms(program.number + 1),
      },
      { title: "Add keys from audio…", run: () => commands.importKit(nextKey(program)) },
    );
  }

  items.push({ title: "Export program…", run: () => void run.exportPrograms([program.number]) });
  if (commands) {
    items.push({ separator: true }, { title: "Delete program", run: () => void commands.removeProgram() });
  }

  return items;
}

/**
 * Build items for the Program actions menu in the program's Details. Pass
 * renumber to start the edit of the program's number in place.
 */
export function programActionItems(
  details: BankDetails,
  program: BankProgram,
  commands: BankCommands,
  renumber: () => void,
): ContextMenuItem[] {
  const free = firstFreeProgram(details, program);
  const taken = details.programs.some(each => each.number === free);

  return [
    { title: "Add keys from audio…", hint: ADD_KEYS_TITLE, run: () => commands.importKit(nextKey(program)) },
    { title: "Change program number…", hint: MOVE_PROGRAM_TITLE, run: renumber },
    { separator: true },
    { title: "Copy program", shortcut: copyKeys(), hint: COPY_PROGRAM_TITLE, run: commands.copyProgram },
    { title: duplicateToLabel(free), enabled: !taken, run: () => void commands.moveProgram(free, true) },
    { separator: true },
    { title: "Delete program", hint: DELETE_PROGRAM_TITLE, run: () => void commands.removeProgram() },
  ];
}

/** Build items for the programs list's Add menu. */
export function addMenuItems(
  clipboard: BankClipboard | null,
  run: {
    addProgram(): Promise<unknown>;
    addWavePrograms(): void;
    readPresets(): void;
    pastePrograms(after: null): Promise<unknown>;
  },
): ContextMenuItem[] {
  return [
    { title: "New program", run: () => void run.addProgram() },
    { title: PROGRAMS_FROM_AUDIO, run: () => run.addWavePrograms() },
    { title: "Program from a preset…", run: () => run.readPresets() },
    { separator: true },
    {
      title: "Paste",
      shortcut: pasteKeys(),
      enabled: Boolean(clipboard),
      run: () => void run.pastePrograms(null),
    },
  ];
}
