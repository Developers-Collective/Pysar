import { useEffect, useRef } from "react";
import type { ArchiveDocument, SoundStateName } from "../../../shared/archives";
import { onSoundRowsChanged } from "../../core/workspace/archiveHost";
import { stateNames } from "./listWords";
import { SOUND_PAGE_SIZE, type SoundDataSource } from "./SoundDataSource";
import { statesShown, toggleState } from "./soundStates";
import type { ListViewState } from "./useSoundListState";

interface SoundPagesOptions {
  archive: ArchiveDocument;
  source: SoundDataSource;
  types: number;
  onTypesChange(types: number): void;
  state: ListViewState;

  /** The pages that hold the rows in view, first to last. */
  firstPage: number;
  lastPage: number;
}

/**
 * Keep the pages of the rows in view loaded and fresh. The list redraws as
 * the pages arrive.
 *
 * Returns the state filter's words, like "edited or missing", and the
 * archive's state counts. partial is true while the host is still counting
 * the sounds that match the state filter. pickState toggles a state filter.
 */
export function useSoundPages({
  archive,
  source,
  types,
  onTypesChange,
  state,
  firstPage,
  lastPage,
}: SoundPagesOptions) {
  const { query, total, retry } = state;

  // Refetch rows after every edit (undo and redo included) and when the host
  // learns more, like which sounds are empty. Saving clears the edited states,
  // and a missing stream file that was found becomes readable. Both change the
  // rows too.
  useEffect(() => {
    source.revise(archive.id, archive.editRevision);
  }, [archive.id, archive.editRevision, source]);

  useEffect(() => {
    return onSoundRowsChanged(change => {
      if (change.id === archive.id) {
        source.refresh(archive.id);
      }
    });
  }, [archive.id, source]);

  const saved = useRef({ dirty: archive.dirty, missing: archive.externalFiles.missing });
  useEffect(() => {
    const before = saved.current;
    saved.current = { dirty: archive.dirty, missing: archive.externalFiles.missing };
    if (before.dirty !== archive.dirty || before.missing !== archive.externalFiles.missing) {
      source.refresh(archive.id);
    }
  }, [archive.id, archive.dirty, archive.externalFiles.missing, source]);

  // Watch the pages in view and one more page on each side. Scrolling a little
  // then finds its rows already loaded.
  useEffect(() => {
    if (total === 0) {
      return;
    }

    const last = total === null ? 0 : Math.max(0, Math.ceil(total / SOUND_PAGE_SIZE) - 1);
    const pages: number[] = [];
    for (let page = firstPage; page <= Math.min(lastPage, last); page++) {
      pages.push(page);
    }

    if (lastPage < last) {
      pages.push(lastPage + 1);
    }

    if (firstPage > 0) {
      pages.push(firstPage - 1);
    }

    return source.watch({
      id: archive.id,
      query,
      types,
      pages,
      onPage: page => {
        state.view.current = { ...state.view.current, total: page.total };
        state.setTotal(page.total);
        state.redraw(value => value + 1);
      },
      onError: reason => state.setError(reason.message),
    });
  }, [archive.id, query, types, firstPage, lastPage, total, retry, source]);

  const stateSummary = source.stateSummary(archive.id);
  const shownStates = statesShown(types);
  const shownState = shownStates.length ? stateNames(shownStates) : null;
  const partial = Boolean(shownState && stateSummary && !stateSummary.complete);
  const pickState = (stateName: SoundStateName) => onTypesChange(toggleState(types, stateName));

  return { shownState, stateSummary, partial, pickState };
}
