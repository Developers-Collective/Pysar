import { type KeyboardEvent, type RefObject, useEffect, useMemo, useRef, useState } from "react";
import type { BankDetails, BankProgram, BankRow, BankUsage, BankWave, BankWaveChoice } from "../../../shared/banks";
import { useFileDrop } from "../../core/drops/fileDrops";
import { takeSelectAll } from "../../core/workspace/soundSelection";
import type { ArchiveTab } from "../../core/workspace/useArchiveTabs";
import type { InlineError } from "../../ui/notify/ErrorDetails";
import { usePlayingInput } from "../keyboard/playingInput";
import { addRegion, removeRegions } from "./bankEdits";
import { preparePlayback } from "./bankHost";
import { type MapEditing, nearestRegion, type Picking, resizeRegionEdge } from "./bankMapModel";
import {
  auditionKey,
  auditionVelocity,
  DEFAULT_VELOCITY,
  type InspectorTab,
  programKeys,
  wavesByNumber,
} from "./banksModel";
import { type RegionNote, regionNote, steppedRegion } from "./regionPlayerModel";
import { type BankActions, useBankActions } from "./useBankActions";
import { type BankAudition, useBankAudition } from "./useBankAudition";
import { useBankCommands } from "./useBankCommands";
import { useBankDetails, useBankUsage, useBankWaveChoices } from "./useBankData";
import { type ProgramSelection, useProgramSelection } from "./useProgramSelection";
import { type RegionPlayback, useRegionPlayback } from "./useRegionPlayback";

// How long a menu's Play sounds a region, in ms.
const PLAY_MS = 900;

/** What the host says about the bank that the workspace shows. */
export interface ShownBank {
  /**
   * The bank's details. While another bank loads, these are still the
   * previous bank's, so the workspace doesn't flash empty.
   */
  details: BankDetails | null;

  /** Whether details belong to the shown bank. */
  current: boolean;

  /** details once they're current. Edits and notes act on these only. */
  ready: BankDetails | null;
  editable: boolean;
  error: InlineError | null;
  waves: Map<number, BankWave>;

  /** The waves a region can play. Null until they're loaded. */
  choices: BankWaveChoice[] | null;

  /** Which keys the archive's sequences play. Null until it's worked out. */
  usage: BankUsage | null;
}

/** The notes played in the bank editor and how they're played. */
export interface BankKeyboard {
  audition: BankAudition;
  velocity: number;
  setVelocity(velocity: number): void;

  /** Why the last note couldn't play, or null. */
  error: string | null;

  /** The MIDI notes held on the computer keyboard or a MIDI device. */
  held: ReadonlySet<number>;

  /** Play a region of the shown program until the next call. Null stops it. */
  playRegion(index: number | null): void;

  /** Play a region of the shown program briefly, like a menu's Play. */
  playOnce(index: number): void;
}

/**
 * What the user's picks in the workspace do: which tab of Details shows and
 * what the region player plays. With Autoplay on, a program or a region that
 * the user picks plays at once.
 */
export interface BankPicks {
  tab: InspectorTab;
  setTab(tab: InspectorTab): void;

  /** The note of the first picked region, or null without one. */
  note: RegionNote | null;
  playback: RegionPlayback;

  /** Show the program that the user picked with a click or the keys. */
  pickProgram(number: number): void;

  /**
   * Pick a region the way a click or the keys did. A pick while Details
   * shows the Program tab turns it to the Region tab.
   */
  pickRegion(index: number, how: Picking): void;
  canStep(by: -1 | 1): boolean;

  /** Pick the region before or after the picked one, like Previous and Next. */
  step(by: -1 | 1): void;

  /** Play the middle region of the shown program briefly, for a menu's Play. */
  playProgram(program: BankProgram): void;

  /** The workspace's key handler for Space and the other playback keys. */
  onKeyDown(event: KeyboardEvent<HTMLElement>): void;
}

/** Coordinate selection, audition, region dragging and actions for one bank. */
export function useBankWorkspace({ archive, row }: { archive: ArchiveTab; row: BankRow }) {
  const bank = useShownBank(archive, row);
  const selection = useProgramSelection(row.index, bank.details);
  const keyboard = useBankKeyboard(archive.id, row.index, bank.ready, selection);
  const { playing, picked } = selection;

  const actions = useBankActions({
    archive,
    row,
    ready: bank.ready,
    editable: bank.editable,
    playing,
    picked,
    selectProgram: selection.selectProgram,
    selectRegions: selection.selectRegions,
    resetDraft: selection.resetPreview,
  });
  const editing = regionEditing(bank.ready, selection, actions);

  const instrumentDrop = useFileDrop<HTMLDivElement>(paths => actions.readPresets(paths), {
    extensions: [".dls", ".sf2"],
    disabled: !bank.editable || !bank.ready?.canImport,
  });
  const editor = useEditorPage(selection.pickAll);
  const picks = useBankPicks(bank.waves, Boolean(bank.ready && !bank.ready.error), selection, keyboard);

  return { bank, selection, keyboard, actions, editing, instrumentDrop, editor, picks };
}

function useShownBank(archive: ArchiveTab, row: BankRow): ShownBank {
  const { details, current, error } = useBankDetails(archive, row.index);
  const waves = useMemo(() => wavesByNumber(details), [details]);
  const choices = useBankWaveChoices(row, details, archive);
  const usage = useBankUsage(archive.id, row.index, Boolean(current && details && !details.error));

  // Keep details dimmed with ready=null while a newly selected bank loads so
  // edits and audition cannot act on the previous bank's data.
  const ready = current ? details : null;
  const editable = Boolean(ready && !ready.error && ready.editProblem === null);

  return { details, current, ready, editable, error, waves, choices, usage };
}

function useBankKeyboard(
  archiveId: string,
  bankIndex: number,
  ready: BankDetails | null,
  { playing, shown }: ProgramSelection,
): BankKeyboard {
  const [velocity, setVelocity] = useState(DEFAULT_VELOCITY);
  const [error, setError] = useState<string | null>(null);

  const [shownBank, setShownBank] = useState(bankIndex);
  if (shownBank !== bankIndex) {
    setShownBank(bankIndex);
    setError(null);
  }

  // Pre-warm audio output so the first audition key sounds without startup lag.
  useEffect(() => {
    void preparePlayback(archiveId).catch(() => {});
  }, [archiveId]);

  const audition = useBankAudition(archiveId, bankIndex, setError);

  const inputProgram = ready && playing ? playing.number : null;
  const [low, high] = (playing && programKeys(playing)) ?? [null, null];
  const input = useMemo(
    () =>
      inputProgram === null
        ? null
        : {
            archiveId,
            bankIndex,
            program: inputProgram,
            velocity,
            audition,
            onVelocity: setVelocity,
            range: low === null || high === null ? null : ([low, high] as const),
          },
    [inputProgram, archiveId, bankIndex, velocity, audition, low, high],
  );
  const held = usePlayingInput(input);

  function playRegion(index: number | null): void {
    audition.release("region");
    const region = index === null ? undefined : shown?.regions[index];
    if (region && playing) {
      audition.press("region", playing.number, auditionKey(region), auditionVelocity(region, velocity));
    }
  }

  function playOnce(index: number): void {
    playRegion(index);
    window.setTimeout(() => playRegion(null), PLAY_MS);
  }

  return { audition, velocity, setVelocity, error, held, playRegion, playOnce };
}

// Pass ready as false while the bank's details are the previous bank's or
// can't be read. The player then has nothing to play.
function useBankPicks(
  waves: ReadonlyMap<number, BankWave>,
  ready: boolean,
  selection: ProgramSelection,
  keyboard: BankKeyboard,
): BankPicks {
  const [tab, setTab] = useState<InspectorTab>("region");
  const { shown, picked, playing } = selection;
  const first = picked[0] ?? 0;
  const note = regionNote(ready ? shown : null, first, waves, keyboard.velocity);
  const playback = useRegionPlayback(keyboard.audition, note);
  const count = shown?.regions.length ?? 0;
  const canStep = (by: -1 | 1) => steppedRegion(first, count, by) !== null;

  // Only the user's own picks play with Autoplay on, never a program that
  // shows because a bank loaded or the view opened.
  function pickProgram(number: number): void {
    if (number === playing?.number) {
      return;
    }

    selection.selectProgram(number);
    if (playback.autoplay) {
      playback.audition();
    }
  }

  function pickRegion(index: number, how: Picking): void {
    selection.pickRegion(index, how);
    setTab(current => (current === "program" ? "region" : current));
    if (playback.autoplay && !how.toggle && !how.range) {
      playback.audition();
    }
  }

  // Previous and Next play the region they pick while a note plays, or with
  // Autoplay on.
  function step(by: -1 | 1): void {
    const next = steppedRegion(first, count, by);
    if (next === null) {
      return;
    }

    selection.selectRegions([next]);
    if (playback.playing || playback.autoplay) {
      playback.audition();
    }
  }

  const onKeyDown = useBankCommands({ playback, ready: note !== null, canStep, step });

  return {
    tab,
    setTab,
    note,
    playback,
    pickProgram,
    pickRegion,
    canStep,
    step,
    playProgram: program => keyboard.playOnce(Math.floor((program.regions.length - 1) / 2)),
    onKeyDown,
  };
}

/**
 * What the key map does to the shown program's regions: resize, add and
 * remove. Undefined while the bank can't be edited.
 */
function regionEditing(
  ready: BankDetails | null,
  selection: ProgramSelection,
  actions: BankActions,
): MapEditing | undefined {
  const { playing, picked } = selection;
  const commands = actions.commands;
  if (!commands || !playing || !ready) {
    return undefined;
  }

  return {
    onResize(resizing) {
      const result = resizeRegionEdge(playing, ready, resizing);
      if (!("error" in result)) {
        selection.previewRegions(result.regions);
      }
    },
    onResized(cancel) {
      const regions = selection.takePreview();
      if (cancel || !regions || JSON.stringify(regions) === JSON.stringify(playing.regions)) {
        selection.resetPreview();
        return;
      }

      void actions.setRegions(regions, "Resize a region", picked);
    },
    onAdd(key) {
      const nearest = nearestRegion(playing, key);
      if (nearest) {
        commands.change(addRegion(playing, key, nearest, ready.stores, ready.platform), "Add a region");
      }
    },
    onRemove() {
      commands.change(removeRegions(playing, picked), picked.length > 1 ? "Delete regions" : "Delete a region");
    },
  };
}

/** The bank editor's stage. Select All inside it runs pickAll. */
function useEditorPage(pickAll: () => void): RefObject<HTMLElement | null> {
  const editor = useRef<HTMLElement | null>(null);

  // macOS Cmd+A often triggers selectstart on body rather than a keydown event
  // inside the webview. Intercept both so Select All selects all regions.
  const latestPickAll = useRef(pickAll);
  latestPickAll.current = pickAll;

  useEffect(() => {
    function selectStart(event: Event): void {
      if (event.target !== document.body && event.target !== document.documentElement) {
        return;
      }

      if (!editor.current?.contains(document.activeElement)) {
        return;
      }

      event.preventDefault();
      latestPickAll.current();
    }

    document.addEventListener("selectstart", selectStart);
    const untake = takeSelectAll(() => latestPickAll.current());

    return () => {
      document.removeEventListener("selectstart", selectStart);
      untake();
    };
  }, []);

  return editor;
}
