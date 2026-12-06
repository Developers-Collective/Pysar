import type { MouseEvent as ReactMouseEvent, RefObject } from "react";
import type { ArchiveDocument, SoundRow } from "../../../shared/archives";
import type { TransferSound } from "../../../shared/pasting";
import type { Anchor } from "../../ui/menus/menuModel";
import { useSoundMenu } from "../exporting/useSoundMenu";
import type { PlaybackList } from "../player/playerTypes";
import type { SoundPlayer } from "../player/SoundPlayer";
import { useReplaceDrop } from "../replacing/replace";
import { useSoundActions } from "../soundActions/useSoundActions";
import { ROW_HEIGHT } from "./listViewModel";
import { hasDetails } from "./SoundListRow";
import { transferOf } from "./selectionModel";
import type { ListViewState } from "./useSoundListState";

interface ListActionOptions {
  archive: ArchiveDocument;
  player: SoundPlayer;
  state: ListViewState;
  selectedRow: SoundRow | undefined;
  pickedRef: RefObject<TransferSound[]>;
  playable(row: SoundRow): boolean;

  /** Return the row at a list index from the cached pages. */
  rowAt(index: number): SoundRow | undefined;

  /** Return the place of the row at a list index, for Next and Autoplay. */
  place(index: number): PlaybackList;
  isPicked(index: number, row: SoundRow | undefined): boolean;
  select(index: number): void;
  showSound(soundId: number): void;
  onOpenDetails(sound: SoundRow): void;
}

/**
 * Whether a contextmenu event comes from the menu key rather than the mouse.
 *
 * Chromium marks the menu key's event with an empty pointerType. WebView2
 * sends "mouse" with button -1 instead. WebKit's events are mouse events,
 * and a Ctrl-click there is button 0 with the Control key.
 */
function fromMenuKey(event: ReactMouseEvent): boolean {
  if (event.button === -1) {
    return true;
  }

  const native = event.nativeEvent;
  if ("pointerType" in native) {
    return native.pointerType === "";
  }

  return event.button !== 2 && !event.ctrlKey;
}

/** Return the list index of the row under target, or null outside the rows. */
function pointedIndex(target: Element): number | null {
  const row = target.closest<HTMLElement>("[data-sound-index]");
  const index = Number(row?.dataset.soundIndex);
  return Number.isInteger(index) ? index : null;
}

/** Share playback and edit actions between rows and their context menus. */
export function useListActions({
  archive,
  player,
  state,
  selectedRow,
  pickedRef,
  playable,
  rowAt,
  place,
  isPicked,
  select,
  showSound,
  onOpenDetails,
}: ListActionOptions) {
  // The screen point just under a sound's name. Menus and explanations opened
  // from the keyboard appear there.
  function anchorOf(soundId: number): { x: number; y: number } {
    const grid = state.grid.current;
    const cell = grid?.querySelector<HTMLElement>(`[data-sound-id="${soundId}"] [role="gridcell"]:nth-child(3)`);
    if (cell) {
      const box = cell.getBoundingClientRect();
      return { x: box.left + 8, y: box.bottom + 2 };
    }

    if (!grid) {
      return { x: 0, y: 0 };
    }

    // The row isn't rendered. Point below the column headers instead.
    const box = grid.getBoundingClientRect();
    return { x: box.left + 8, y: box.top + ROW_HEIGHT * 2 };
  }

  // The selected sound plays from its place in the list. Next and Autoplay
  // then go on from there.
  function play(row: SoundRow): void {
    const selected = selectedRow?.sound_id === row.sound_id ? state.selected : null;
    const list = selected === null ? undefined : place(selected);
    player.toggle(archive.id, row, list);
  }

  const {
    actions,
    onKeyDown: actionKey,
    renaming,
    editName,
    overlay,
  } = useSoundActions({
    archive,
    anchorOf,
    show: showSound,
    canPlay: playable,
    play,
    openDetails: row => {
      if (hasDetails(row)) {
        onOpenDetails(row);
      }
    },
    focus: () => state.grid.current?.focus({ preventScroll: true }),
  });
  const replaceDrop = useReplaceDrop(archive.id);

  // Right-click selects the row unless the row is part of the selection. Then
  // the menu opens for the selection. Shift+F10 and the menu key open the menu
  // for the focused row, under its name.
  const [openSoundMenu, soundMenu] = useSoundMenu(archive.id, actions);
  function openMenuAt(at: Anchor, index: number, row: SoundRow): void {
    const kept = isPicked(index, row);
    if (!kept) {
      select(index);
    }

    openSoundMenu(at, row, kept ? pickedRef.current : [transferOf(row)]);
  }

  function showSoundMenu(event: ReactMouseEvent<HTMLDivElement>): void {
    const target = event.target;
    if (!(target instanceof Element) || target.closest("input")) {
      return;
    }

    const fromKeys = fromMenuKey(event);
    const index = fromKeys ? state.selected : pointedIndex(target);
    if (index === null) {
      return;
    }

    const row = index === state.selected ? selectedRow : rowAt(index);
    if (!row) {
      return;
    }

    event.preventDefault();
    const at = fromKeys ? anchorOf(row.sound_id) : { x: event.clientX, y: event.clientY };
    openMenuAt(at, index, row);
  }

  return {
    anchorOf,
    actionKey,
    renaming,
    editName,
    overlay,
    replaceDrop,
    soundMenu,
    openMenuAt,
    showSoundMenu,
  };
}
