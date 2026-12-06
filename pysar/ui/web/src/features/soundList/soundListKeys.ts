// The sound list's keys: selection, playback, Details and the shortcuts of
// the right-click menu. soundListKey() handles a key pressed in the grid, and
// gridShortcuts() lists the keys for screen readers.

import type { KeyboardEvent as ReactKeyboardEvent } from "react";
import type { ArchiveDocument, SoundRow } from "../../../shared/archives";
import { detectPlatform, isMac } from "../../core/common";
import type { SoundPlayer } from "../player/SoundPlayer";
import { ROW_HEIGHT, SEEK_FINE, SEEK_STEP } from "./listViewModel";
import { hasDetails } from "./SoundListRow";
import { keyTarget, selectsAll } from "./selectionModel";
import type { SoundListModel } from "./useSoundList";

type ListKeyEvent = ReactKeyboardEvent<HTMLDivElement>;

/** The list's model and the props that the list's keys act on. */
export interface SoundListKeyContext {
  model: SoundListModel;
  archive: ArchiveDocument;
  player: SoundPlayer;
  detailsOpen: boolean;
  onOpenDetails(sound: SoundRow): void;
  onCloseDetails?(): void;
  onOpenEditor?(sound: SoundRow): void;
}

const ARROW_STEPS: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1 };

// The keys that soundListKey() handles, written the way aria-keyshortcuts
// expects. Command stands for Meta on macOS and Control elsewhere.
const GRID_KEYS = [
  "ArrowUp",
  "ArrowDown",
  "Home",
  "End",
  "PageUp",
  "PageDown",
  "Space",
  "Shift+Space",
  "Enter",
  "Escape",
  "Shift+ArrowUp",
  "Shift+ArrowDown",
  "ArrowLeft",
  "ArrowRight",
  "Shift+ArrowLeft",
  "Shift+ArrowRight",
  "0",
  "L",
  "A",
  "S",
  "Command+A",
  "Command+Enter",
  "Command+ArrowLeft",
  "Command+ArrowRight",
  "F2",
  "Delete",
  "Command+D",
  "Command+R",
  "Shift+F12",
  "Shift+F10",
];

/** List the keys that the grid handles, for its aria-keyshortcuts. */
export function gridShortcuts(mac: boolean): string {
  const command = mac ? "Meta" : "Control";
  return GRID_KEYS.map(key => key.replace("Command", command)).join(" ");
}

/**
 * Handle a key pressed in the sound list: selection, playback, Details and the
 * shortcuts of the right-click menu. Keys typed into a field are left alone.
 */
export function soundListKey(context: SoundListKeyContext, event: ListKeyEvent): void {
  const { model } = context;
  const target = event.target;
  const total = model.state.total;
  if (!(target instanceof Element) || target.closest('[role="separator"], input, textarea, select') || !total) {
    return;
  }

  const focusedRow = target.closest<HTMLElement>("[data-sound-index]");
  if (target !== event.currentTarget && !focusedRow) {
    return;
  }

  // Cmd+A (Ctrl+A) selects every sound instead of page text.
  if (selectsAll(event, detectPlatform())) {
    event.preventDefault();
    model.selection.pickAll();
    return;
  }

  if (stepBack(context, event) || menuKey(context, event)) {
    return;
  }

  // The right-click menu's keys: F2, Del, Ctrl+D, Ctrl+R and Shift+F12.
  const { selectedRow, pickedRef } = model.selection;
  if (selectedRow && model.actions.actionKey(event, selectedRow, pickedRef.current)) {
    event.preventDefault();
    return;
  }

  if (commandKey(context, event, total) || event.altKey || event.ctrlKey || event.metaKey) {
    return;
  }

  if (playbackKey(context, event)) {
    event.preventDefault();
    return;
  }

  if (!pressKey(context, event, target)) {
    moveKey(context, event, total, focusedRow);
  }
}

/**
 * Step back one stage on Escape. The first Escape goes from several selected
 * sounds to the focused one. The next closes Details, and the one after that
 * selects nothing. Return whether the key was handled.
 */
function stepBack({ model, detailsOpen, onCloseDetails }: SoundListKeyContext, event: ListKeyEvent): boolean {
  const { selection, state } = model;
  const plain = !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey;
  if (event.key !== "Escape" || !plain) {
    return false;
  }

  if (!selection.picks && !detailsOpen && state.selected === null) {
    return false;
  }

  event.preventDefault();
  event.stopPropagation();
  if (selection.picks && state.selected !== null) {
    selection.select(state.selected);
  } else if (selection.picks) {
    selection.dropPicks();
  } else if (detailsOpen) {
    onCloseDetails?.();
  } else {
    selection.clearSelection();
  }

  return true;
}

/**
 * Open the right-click menu for the focused row on Shift+F10. WebView2 sends
 * no contextmenu event for it. Return whether the key was handled.
 */
function menuKey({ model }: SoundListKeyContext, event: ListKeyEvent): boolean {
  const { selectedRow } = model.selection;
  const selected = model.state.selected;
  const shiftOnly = event.shiftKey && !event.altKey && !event.ctrlKey && !event.metaKey;
  if (event.key !== "F10" || !shiftOnly || selected === null || !selectedRow) {
    return false;
  }

  event.preventDefault();
  model.actions.openMenuAt(model.actions.anchorOf(selectedRow.sound_id), selected, selectedRow);
  return true;
}

/**
 * Handle the list's Cmd keys. Cmd+Enter opens a sequence in the editor.
 * Cmd+Left and Cmd+Right select the previous or next sound and play it.
 * Other platforms use Ctrl. Return whether the key was handled.
 */
function commandKey(context: SoundListKeyContext, event: ListKeyEvent, total: number): boolean {
  const { model, archive, player, onOpenEditor } = context;
  const { selectedRow } = model.selection;
  const command = isMac() ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
  if (!command || event.altKey || event.shiftKey || !selectedRow) {
    return false;
  }

  if (event.key === "Enter" && selectedRow.sound_type === "SEQ" && onOpenEditor) {
    event.preventDefault();
    onOpenEditor(selectedRow);
    return true;
  }

  const step = ARROW_STEPS[event.key];
  const selected = model.state.selected;
  if (step === undefined || selected === null) {
    return false;
  }

  event.preventDefault();
  const index = Math.max(0, Math.min(total - 1, selected + step));
  model.selection.select(index);

  const row = model.rows.rowAt(index);
  if (row && model.playback.playable(row)) {
    void player.play(archive.id, row, 0, false, model.playback.place(index));
  }

  return true;
}

/**
 * Handle the playback keys without Ctrl, Cmd or Alt. Left and Right seek, and
 * Shift makes the steps finer. 0 returns to the start. L toggles looping and A
 * toggles autoplay. S stops. The seek and stop keys act only on a sound that
 * plays from this archive. Return whether the key was one of them.
 */
function playbackKey({ model, archive, player }: SoundListKeyContext, event: ListKeyEvent): boolean {
  const playback = model.playback.state;
  const ours = playback.documentId === archive.id && playback.sound !== null;
  const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
  const step = ARROW_STEPS[key];
  if (step !== undefined) {
    if (!ours) {
      return false;
    }

    player.seek(playback.position + step * (event.shiftKey ? SEEK_FINE : SEEK_STEP));
    return true;
  }

  if (event.shiftKey) {
    return false;
  }

  if (key === "0" && ours) {
    player.seek(0);
    return true;
  }

  if (key === "l") {
    player.setLoop(!playback.looping);
    return true;
  }

  if (key === "a") {
    player.setAutoplay(!playback.autoplay);
    return true;
  }

  if (key === "s" && ours) {
    player.stop();
    return true;
  }

  return false;
}

/**
 * Handle Enter and Space on the focused row. Enter opens or closes Details
 * for a sound that has them. Space plays or pauses, and Shift+Space plays
 * from the start. Return whether the key was handled.
 *
 * Native buttons keep Enter and Space. The arrow keys still work after
 * tabbing to a row's play button and return focus to the grid.
 */
function pressKey(context: SoundListKeyContext, event: ListKeyEvent, target: Element): boolean {
  const { model, archive, player, detailsOpen, onOpenDetails, onCloseDetails } = context;
  const { selectedRow } = model.selection;
  const selected = model.state.selected;
  const pressed = event.key === "Enter" || event.key === " ";
  if (!pressed || !selectedRow || selected === null || target.closest("button")) {
    return false;
  }

  event.preventDefault();
  if (event.repeat) {
    return true;
  }

  if (event.key === "Enter" && hasDetails(selectedRow)) {
    if (detailsOpen) {
      onCloseDetails?.();
    } else {
      onOpenDetails(selectedRow);
    }

    return true;
  }

  if (!model.playback.playable(selectedRow)) {
    return true;
  }

  const list = model.playback.place(selected);
  if (event.key === " " && event.shiftKey) {
    void player.play(archive.id, selectedRow, 0, false, list);
  } else {
    player.toggle(archive.id, selectedRow, list);
  }

  return true;
}

/**
 * Move through the list with the arrow keys, Home, End, Page Up and Page
 * Down. Shift extends the selection from the anchor. A plain move selects the
 * row and auditions it.
 */
function moveKey({ model }: SoundListKeyContext, event: ListKeyEvent, total: number, row: HTMLElement | null): void {
  const { state, selection } = model;
  const current = row ? Number(row.dataset.soundIndex) : state.selected;

  // After the selection was cleared, Up and Down select the sound that was
  // focused before.
  const vertical = event.key === "ArrowUp" || event.key === "ArrowDown";
  const resume = current === null && vertical ? selection.cleared.current : null;

  let next: number | null;
  if (resume !== null) {
    next = Math.min(resume, total - 1);
  } else {
    next = keyTarget(event.key, current, total, Math.floor(state.height / ROW_HEIGHT));
  }

  if (next === null) {
    return;
  }

  event.preventDefault();
  if (event.shiftKey) {
    selection.extendTo(next);
  } else {
    selection.selectAndAudition(next);
  }
}
