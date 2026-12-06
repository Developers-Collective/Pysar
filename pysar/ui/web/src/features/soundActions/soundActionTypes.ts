// Actions shared by sound menus, shortcuts and window commands. Undoable edits
// confirm with an Undo toast. A delete that gives the game's sounds new IDs
// asks in a sheet first.

import type { ArchiveDocument, SoundRow } from "../../../shared/archives";
import type { TransferSound } from "../../../shared/pasting";
import type { Anchor } from "../../ui/menus/menuModel";
import type { DeletePlan, KindChoices, SoundUsages } from "./soundActionsHost";

/** Archive and list controls used by sound actions. */
export interface ActionList {
  archive: ArchiveDocument;

  /** Anchor below a sound's row for a popover or menu opened from a key. */
  anchorOf(soundId: number): Anchor;
  canPlay(row: SoundRow): boolean;
  play(row: SoundRow): void;
  openDetails(row: SoundRow): void;

  /** Select a sound once its row is available, including newly added sounds. */
  show(soundId: number): void;

  /** Return keyboard focus to the list. */
  focus(): void;
}

/** Rename field location: the list's Name cell or the Details title. */
export type RenamePlace = "list" | "details";

/** An in-progress sound rename and its validation state. */
export interface Renaming {
  soundId: number;
  original: string;
  value: string;
  where: RenamePlace;

  /** Validation error shown below the field. null means none. */
  error: string | null;
}

/**
 * What a rename's field calls: change on each keystroke, commit to take the
 * name and cancel to keep the old one.
 */
export interface SoundNameEditor {
  change(value: string): void;
  commit(): void;
  cancel(): void;
}

/** Commands shared by the sound list and its context menu. */
export interface SoundActions {
  play(row: SoundRow): void;
  canPlay(row: SoundRow): boolean;
  details(row: SoundRow): void;
  replace(row: SoundRow): void;

  /** Open the sheet that replaces the waves a sequence sound plays. */
  replaceWaves(row: SoundRow): void;

  /**
   * Show a menu at the anchor that asks what to replace of a sequence
   * sound: its notes or the waves it plays.
   */
  replaceChoice(row: SoundRow, at: Anchor): void;
  exportSounds(sounds: readonly TransferSound[]): void;
  copy(sounds: readonly TransferSound[]): void;
  duplicate(sounds: readonly TransferSound[]): void;

  /**
   * Start renaming the sound. The field shows in the list's Name cell, or in
   * Details' title when where is "details".
   */
  rename(row: SoundRow, where?: RenamePlace): void;
  remove(sounds: readonly TransferSound[]): void;
  usages(row: SoundRow, at: Anchor): void;

  /**
   * Show a menu at the anchor with the types the sound can become. Picking
   * one changes the sound in place.
   *
   * Pass known when the host's answer is at hand already. The host isn't
   * asked again then.
   */
  changeKind(row: SoundRow, at: Anchor, known?: KindChoices): void;
  newSound(row: SoundRow): void;
}

/**
 * The popover, menu or sheet that a sound action has open over the list. Its
 * kind tells which one it is.
 */
export type Shown =
  | {
      kind: "sheet";
      ids: number[];
      plan: DeletePlan;
    }
  | {
      kind: "usages";
      at: Anchor;
      usages: SoundUsages;
    }
  | {
      kind: "kinds";
      at: Anchor;
      row: SoundRow;
      kinds: readonly string[];
    }
  | {
      kind: "replaces";
      at: Anchor;
      row: SoundRow;
    };
