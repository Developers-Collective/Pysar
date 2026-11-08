import type { SoundRow } from "../../shared/archives";

// Tells whether a held sound still belongs to its archive.
//
// Sounds are identified by index. Edits can remove them, and so can undos and redos. Undoing a paste
// removes the pasted sounds at the end, and a later paste puts others at the same indices. So a
// holder drops its sound when the index is past ArchiveSummary.sound_count or the host's row
// there has another name. Holders are the tabs (shell/useArchiveTabs.ts, useGoneSounds), the
// list's selection (SoundList), the sequence drafts (useGoneSounds) and SoundPlayer.

/** A sound held by index, with the name it had. A null name means only the index is checked. */
export interface HeldSound { sound_id: number; name: string | null }

/** The host's current row. null when the archive has no such sound, undefined when the host
    couldn't say. */
export type RowNow = Pick<SoundRow, "sound_id" | "name"> | null | undefined;

export type GetSoundRow = (id: string, soundId: number) => Promise<SoundRow | null>;

/** True when the sound is past count, or row is null or names another sound. */
export function isGone(held: HeldSound, count?: number, row?: RowNow): boolean {
  if (count !== undefined && held.sound_id >= count) return true;
  return row === null || (row !== undefined && held.name !== null && row.name !== held.name);
}

/** Fetches the current row via desktop.getSoundRow.

    @returns null when the host raises SessionError (pysar/ui/archives/sessions.py) for a missing
      sound or closed archive. undefined on any other failure. */
export async function rowNow(getRow: GetSoundRow, id: string, soundId: number): Promise<SoundRow | null | undefined> {
  try {
    return await getRow(id, soundId);
  } catch (error) {
    return error instanceof Error && error.name === "SessionError" ? null : undefined;
  }
}

/** The held sounds that are gone (isGone). Sounds past count go without asking. Otherwise the
    host is asked once per index. */
export async function goneOf(getRow: GetSoundRow, id: string, held: readonly HeldSound[], count?: number): Promise<HeldSound[]> {
  const asks = new Map<number, Promise<RowNow>>();
  for (const sound of held) {
    if (!isGone(sound, count) && !asks.has(sound.sound_id)) asks.set(sound.sound_id, rowNow(getRow, id, sound.sound_id));
  }
  const gone: HeldSound[] = [];
  for (const sound of held) {
    const ask = asks.get(sound.sound_id);
    if (!ask || isGone(sound, undefined, await ask)) gone.push(sound);
  }
  return gone;
}

/** Same index, and the same name where both are known. */
export function sameSound(a: HeldSound, b: HeldSound): boolean {
  return a.sound_id === b.sound_id && (a.name === null || b.name === null || a.name === b.name);
}

/** The sounds a tab holds (ArchiveTab in shell/useArchiveTabs.ts). */
export interface HoldsSounds<S extends HeldSound = HeldSound> {
  inspected: S | null;
  sequence: S | null;
  forwardSequence: S | null;
}

export function heldBy<S extends HeldSound>(tab: HoldsSounds<S>): S[] {
  return [tab.inspected, tab.sequence, tab.forwardSequence].filter((sound): sound is S => sound !== null);
}

/** The tab with gone sounds cleared. The inspector empties, the sequence editor goes back to the
    list and Forward won't reopen it. Returns the same object when nothing is gone. */
export function tabWithout<S extends HeldSound, T extends HoldsSounds<S>>(tab: T, gone: (sound: S) => boolean): T {
  const drops = (sound: S | null) => sound !== null && gone(sound);
  const inspected = drops(tab.inspected), sequence = drops(tab.sequence), forwardSequence = drops(tab.forwardSequence);
  if (!inspected && !sequence && !forwardSequence) return tab;
  return {
    ...tab,
    inspected: inspected ? null : tab.inspected,
    sequence: sequence ? null : tab.sequence,
    forwardSequence: forwardSequence ? null : tab.forwardSequence,
  };
}
