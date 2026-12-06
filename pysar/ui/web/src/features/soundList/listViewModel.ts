// Shared pieces of the virtual sound list: its props and its focused row. The
// constants say how tall rows are, how far rows render and how far keys seek.
// The track count pill, the search and filter check and the height that rows
// can scroll into live here too.

import type { PointerEvent as ReactPointerEvent } from "react";
import type { ArchiveDocument, SoundRow } from "../../../shared/archives";
import { ALL_KINDS } from "../../core/search/soundSearch";
import type { RevealRequest } from "../../core/workspace/revealSound";
import type { SoundDragSource } from "../pasting/soundDragTypes";
import type { SoundPlayer } from "../player/SoundPlayer";
import type { SoundDataSource } from "./SoundDataSource";

/** A sound row's height in px. The CSS gets it as --sound-row-height. */
export const ROW_HEIGHT = 30;

// How many rows the list renders above and below the rows in view.
export const OVERSCAN = 8;

// Left and Right seek this many seconds. With Shift they seek one second.
export const SEEK_STEP = 5;
export const SEEK_FINE = 1;

// The px that an ID cell adds to the width of its digits: the padding and
// the right border of SoundList.module.css' .row > div.
export const ID_CELL_PADDING = 25;

/** Archive data and actions available to the virtual sound list. */
export interface SoundListProps {
  archive: ArchiveDocument;
  query: string;
  types: number;
  onTypesChange(types: number): void;
  source: SoundDataSource;
  player: SoundPlayer;
  onSelectionChange(sound: SoundRow | null): void;
  onOpenDetails(sound: SoundRow): void;

  /** Whether the Details panel is open. Enter and Esc in the list close it. */
  detailsOpen?: boolean;
  onCloseDetails?(): void;

  /** Open a sequence in the editor when modified Enter is pressed. */
  onOpenEditor?(sound: SoundRow): void;

  /**
   * Change the search text. The list calls it with "" to show a sound that
   * the search hides.
   */
  onQueryChange?(query: string): void;

  /**
   * The tab's selected sound. The list finds and selects it when it shows
   * again.
   */
  selectedSound?: SoundRow | null;

  /**
   * A request to show a sound. The list calls onRevealed with the request's
   * nonce when it takes the request.
   */
  reveal?: RevealRequest | null;
  onRevealed?(nonce: number): void;

  /**
   * Called on a pointerdown on a row. The handler starts dragging the
   * selection once the pointer moves.
   */
  onDragPress?(event: ReactPointerEvent<HTMLElement>, source: SoundDragSource): void;
}

/**
 * The focused row as the list last saw it, with the filter and the index it
 * had then. The list keeps the row after its cached page is evicted.
 */
export interface FocusedSound {
  filter: string;
  index: number;
  row: SoundRow;
}

/** Whether a search or a filter hides some of the archive's sounds. */
export function isNarrowed(query: string, types: number): boolean {
  return query !== "" || types !== ALL_KINDS;
}

/**
 * Return the height of the list's viewport that rows can show in, in CSS px.
 *
 * The viewport's bottom padding is left out. It keeps the last rows clear of
 * the floating player, so a row scrolled into view has to stop above it.
 */
export function clearHeight(viewport: HTMLElement): number {
  return viewport.clientHeight - Number.parseFloat(getComputedStyle(viewport).paddingBottom);
}

/**
 * Return the track count that the list and the player bar show in a pill, or
 * null to hide the pill. Single-track sounds and sounds with an unknown count
 * show no pill.
 */
export function trackCount(row: Pick<SoundRow, "tracks"> | null | undefined): number | null {
  const count = row?.tracks;
  if (typeof count !== "number" || !Number.isInteger(count) || count < 2) {
    return null;
  }

  return count;
}

/** Format the pill's visible and accessible label, like "8 tracks". */
export function tracksLabel(count: number): string {
  return `${count} tracks`;
}
