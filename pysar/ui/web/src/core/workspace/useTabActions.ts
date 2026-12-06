import { type Dispatch, type RefObject, useCallback, useRef } from "react";
import type { TabDetach, TabDrop, TabHandoff } from "../../../shared/archives";
import { showError } from "../pageErrors";
import {
  closeArchive,
  closeOtherArchives,
  detachArchiveTab,
  moveArchiveTab,
  openArchive,
  renameArchiveTab,
  revealArchive,
  selectArchive,
} from "./archiveHost";
import { groupIndex } from "./tabGroups";
import { TAB_ERRORS, type TabAction, type TabState } from "./tabState";

/** Host actions on open archives and tab handoffs. */
export interface ArchiveActions {
  open(): void;
  select(id: string): void;
  close(id: string): void;
  closeOthers(id: string): void;
  reveal(id: string): void;

  /**
   * Rename an archive's tab. A null name goes back to the archive's own name.
   * The new name arrives with the host's next snapshot.
   */
  rename(id: string, name: string | null): void;
  move(id: string, index: number): void;

  /**
   * Move a tab into another window. Resolves to false when the tab stays in
   * this window. The tab then shows here again.
   */
  detach(id: string, handoff: TabHandoff, drop?: TabDrop): Promise<boolean>;
}

/**
 * Return the actions on open archives. The functions keep their identity
 * across renders. They read the latest tab state through a ref.
 */
export function useTabActions(state: TabState, dispatch: Dispatch<TabAction>): ArchiveActions {
  // Moves need the latest ordering without changing callback identities.
  const latest = useRef(state);
  latest.current = state;

  const open = useCallback(() => {
    void openArchive().catch(error => showError(TAB_ERRORS.open, error));
  }, []);
  const select = useCallback((id: string) => {
    void selectArchive(id).catch(error => showError(TAB_ERRORS.select, error));
  }, []);

  // The host asks about unsaved work before it closes an archive.
  const close = useCallback((id: string) => {
    void closeArchive(id).catch(error => showError(TAB_ERRORS.close, error));
  }, []);
  const closeOthers = useCallback((id: string) => {
    void closeOtherArchives(id).catch(error => showError(TAB_ERRORS.closeOthers, error));
  }, []);
  const reveal = useCallback((id: string) => {
    void revealArchive(id).catch(error => showError(TAB_ERRORS.reveal, error));
  }, []);
  const rename = useCallback((id: string, name: string | null) => {
    void renameArchiveTab(id, name).catch(error => showError(TAB_ERRORS.rename, error));
  }, []);
  const move = useTabMove(latest, dispatch);
  const detach = useTabDetach(dispatch);

  return { open, select, close, closeOthers, reveal, rename, move, detach };
}

function useTabMove(latest: RefObject<TabState>, dispatch: Dispatch<TabAction>): ArchiveActions["move"] {
  // Move immediately for the drag. Revert if the host rejects the move.
  return useCallback((id: string, index: number) => {
    const from = groupIndex(latest.current.tabs, id);
    if (from < 0) {
      return;
    }

    dispatch({ type: "move", id, index });
    void moveArchiveTab(id, index).catch(error => {
      dispatch({ type: "move", id, index: from });
      showError(TAB_ERRORS.move, error);
    });
  }, []);
}

function useTabDetach(dispatch: Dispatch<TabAction>): ArchiveActions["detach"] {
  // The old view has already unmounted for the handoff. Bring it back if the
  // host keeps the tab here or cannot create the destination window.
  return useCallback((id: string, handoff: TabHandoff, drop?: TabDrop): Promise<boolean> => {
    return detachArchiveTab(id, handoff, drop).then(
      (result: TabDetach) => {
        if (result === "none") {
          dispatch({ type: "show", id });
        }

        return result !== "none";
      },
      (error: unknown) => {
        dispatch({ type: "show", id });
        showError(TAB_ERRORS.detach, error);

        return false;
      },
    );
  }, []);
}
