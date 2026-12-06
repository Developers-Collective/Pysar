import { type PointerEvent as ReactPointerEvent, useRef } from "react";
import type { ArchiveDocument, SoundRow, SoundStateName } from "../../../shared/archives";
import { detectPlatform } from "../../core/common";
import type { SoundPlayer } from "../player/SoundPlayer";
import type { SoundListProps } from "./listViewModel";
import { hasDetails } from "./SoundListRow";
import { planPress } from "./selectionModel";
import type { SoundListModel } from "./useSoundList";

interface RowEventOptions {
  model: SoundListModel;
  archive: ArchiveDocument;
  player: SoundPlayer;
  onOpenDetails(sound: SoundRow): void;
  onDragPress: SoundListProps["onDragPress"];
}

/**
 * Handle the pointer on the list's rows. A press selects the row or starts a
 * drag, a click selects, and a double click opens Details or plays. The row's
 * buttons play the sound, filter by one of its states or open Details.
 */
export function useRowEvents({ model, archive, player, onOpenDetails, onDragPress }: RowEventOptions) {
  const { selection, playback } = model;

  // Set from a press until the click that follows it. The press has already
  // selected. That click then selects nothing.
  const pressedRow = useRef(false);

  // Handle a pointerdown on the row at index. planPress() decides what the
  // press does to the selection and whether it may start a drag.
  function press(event: ReactPointerEvent<HTMLDivElement>, index: number, row: SoundRow | undefined): void {
    if (event.button !== 0 || !event.isPrimary) {
      return;
    }

    // The click that follows belongs to this press, whether it lands on the row
    // or bubbles up from a button. The click comes right after the release, so
    // the flag clears one task later. A cancelled press gets no click.
    pressedRow.current = true;
    const release = () => {
      window.removeEventListener("pointerup", release, true);
      window.removeEventListener("pointercancel", release, true);
      window.setTimeout(() => {
        pressedRow.current = false;
      });
    };
    window.addEventListener("pointerup", release, true);
    window.addEventListener("pointercancel", release, true);

    // Buttons focus the row in their own click handlers.
    if (event.target instanceof Element && event.target.closest("button")) {
      return;
    }

    if (!row) {
      selection.select(index);
      return;
    }

    const plan = planPress(event, detectPlatform(), selection.isPicked(index, row));
    if (plan.select === "none") {
      return;
    }

    let drags = plan.drag;
    if (plan.select === "only") {
      selection.selectAndAudition(index);
    } else if (plan.select === "toggle") {
      selection.togglePick(index, row);
    } else if (plan.select === "range" || plan.select === "addRange") {
      // No drag while the range is still loading. The drag would carry the
      // old selection.
      drags = selection.extendTo(index, plan.select === "addRange") && drags;
    }

    const click = plan.clickSelectsOnly ? () => selection.selectAndAudition(index) : undefined;

    // Without drag support the press acts as the click.
    if (!onDragPress) {
      click?.();
    } else if (drags) {
      onDragPress(event, { sourceId: archive.id, sounds: () => selection.pickedRef.current, onClick: click });
    }
  }

  function click(index: number): void {
    if (pressedRow.current) {
      pressedRow.current = false;
      return;
    }

    selection.selectAndAudition(index);
  }

  // Sounds with Details open them. Other sounds play or pause.
  function doubleClick(index: number, row: SoundRow | undefined): void {
    if (row && hasDetails(row)) {
      onOpenDetails(row);
    } else if (row && playback.playable(row)) {
      player.toggle(archive.id, row, playback.place(index));
    }
  }

  // The row's buttons keep the multi-selection when the row is part of it.
  function selectFromButton(index: number, row: SoundRow): void {
    selection.select(index, true, selection.keepsPicks(index, row));
  }

  function play(index: number, row: SoundRow): void {
    selectFromButton(index, row);
    player.toggle(archive.id, row, playback.place(index));
  }

  function pickState(index: number, row: SoundRow, state: SoundStateName): void {
    selectFromButton(index, row);
    model.filters.pickState(state);
  }

  function openDetails(index: number, row: SoundRow): void {
    selectFromButton(index, row);
    onOpenDetails(row);
  }

  return { press, click, doubleClick, play, pickState, openDetails };
}

/** The handlers that the list's rows call. */
export type RowEvents = ReturnType<typeof useRowEvents>;
