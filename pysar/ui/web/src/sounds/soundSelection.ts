import type { TransferSound } from "../../shared/pasting";

// Each tab's list selection, for the Edit menu's Copy (pasting/usePasteCommands.ts). SoundList
// keeps it current.

const selections = new Map<string, TransferSound[]>();

/** Sounds in list order. An empty array clears the entry. */
export function setSelectedSounds(id: string, sounds: TransferSound[]): void {
  if (sounds.length) selections.set(id, sounds);
  else selections.delete(id);
}

export function selectedSounds(id: string): TransferSound[] {
  return selections.get(id) ?? [];
}

/** Drops selected sounds that keep rejects, like ones the archive no longer has (useGoneSounds).
    Works while the list is hidden too. Copy and the list's later reselection read this. */
export function keepSelectedSounds(id: string, keep: (sound: TransferSound) => boolean): void {
  const sounds = selections.get(id);
  if (!sounds?.some(sound => !keep(sound))) return;
  setSelectedSounds(id, sounds.filter(keep));
}

/** Call when the archive's tab closes. */
export function forgetSelectedSounds(id: string): void {
  selections.delete(id);
}

// Select All from the page-drawn menu (shell/menuState.ts) on Windows and Linux. Outside a text
// field it selects the visible list's sounds instead of page text.
let selectAll: (() => void) | null = null;

/** Registers the visible list's Select All. Returns the unregister function. */
export function takeSelectAll(handler: () => void): () => void {
  selectAll = handler;
  return () => { if (selectAll === handler) selectAll = null; };
}

/** Runs the registered Select All. False when no list is registered. */
export function selectAllSounds(): boolean {
  if (!selectAll) return false;
  selectAll();
  return true;
}
