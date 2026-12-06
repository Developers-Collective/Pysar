import type { TransferSound } from "../../../shared/pasting";

const selections = new Map<string, TransferSound[]>();

/**
 * Store the selection of a tab's list. Pass sounds in list order. An empty
 * array clears the selection.
 */
export function setSelectedSounds(id: string, sounds: TransferSound[]): void {
  if (sounds.length > 0) {
    selections.set(id, sounds);
  } else {
    selections.delete(id);
  }
}

export function selectedSounds(id: string): TransferSound[] {
  return selections.get(id) ?? [];
}

/**
 * Remove selected sounds for which keep returns false, such as sounds removed
 * from the archive. Copy and the list share this selection even while the list
 * is hidden.
 */
export function keepSelectedSounds(id: string, keep: (sound: TransferSound) => boolean): void {
  const sounds = selections.get(id);
  if (!sounds?.some(sound => !keep(sound))) {
    return;
  }

  setSelectedSounds(id, sounds.filter(keep));
}

/** Forget a tab's selection. Call it when the archive's tab closes. */
export function forgetSelectedSounds(id: string): void {
  selections.delete(id);
}

// Outside a text field, the page menu's Select all selects the visible list's
// sounds instead of page text.
let selectAll: (() => void) | null = null;

/** Register the visible list's Select all. Return its unregister function. */
export function takeSelectAll(handler: () => void): () => void {
  selectAll = handler;

  return () => {
    if (selectAll === handler) {
      selectAll = null;
    }
  };
}

/** Run the registered Select all. Return false when no list is registered. */
export function selectAllSounds(): boolean {
  if (!selectAll) {
    return false;
  }

  selectAll();

  return true;
}
