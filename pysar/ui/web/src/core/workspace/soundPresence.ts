import type { SoundRow } from "../../../shared/archives";

/**
 * A retained sound ID and its original name. A null name means only the ID is
 * checked.
 */
export interface HeldSound {
  sound_id: number;
  name: string | null;
}

/**
 * The host's current row. null when the archive has no such sound, undefined
 * when the host couldn't say.
 */
export type RowNow = Pick<SoundRow, "sound_id" | "name"> | null | undefined;

export type GetSoundRow = (id: string, soundId: number) => Promise<SoundRow | null>;

/**
 * Return whether a held sound is gone. It's gone when its ID is past count or
 * row is null. It's also gone when row has another name. Leave out count or
 * row when it isn't known.
 */
export function isGone(held: HeldSound, count?: number, row?: RowNow): boolean {
  if (count !== undefined && held.sound_id >= count) {
    return true;
  }

  if (row === null) {
    return true;
  }

  return row !== undefined && held.name !== null && row.name !== held.name;
}

/**
 * Ask the host for a sound's current row.
 *
 * Return null when the host raises SessionError for a missing sound or closed
 * archive. Return undefined on any other failure.
 */
export async function rowNow(getRow: GetSoundRow, id: string, soundId: number): Promise<SoundRow | null | undefined> {
  try {
    return await getRow(id, soundId);
  } catch (error) {
    return error instanceof Error && error.name === "SessionError" ? null : undefined;
  }
}

/**
 * Return retained sounds whose IDs no longer exist or whose names changed.
 * IDs past count need no host request. Other IDs are checked once each.
 */
export async function goneOf(
  getRow: GetSoundRow,
  id: string,
  held: readonly HeldSound[],
  count?: number,
): Promise<HeldSound[]> {
  const asks = new Map<number, Promise<RowNow>>();
  for (const sound of held) {
    if (!isGone(sound, count) && !asks.has(sound.sound_id)) {
      asks.set(sound.sound_id, rowNow(getRow, id, sound.sound_id));
    }
  }

  const gone: HeldSound[] = [];
  for (const sound of held) {
    const ask = asks.get(sound.sound_id);
    if (!ask || isGone(sound, undefined, await ask)) {
      gone.push(sound);
    }
  }

  return gone;
}

/** Return whether a and b match by ID, and by name where both are known. */
export function sameSound(a: HeldSound, b: HeldSound): boolean {
  return a.sound_id === b.sound_id && (a.name === null || b.name === null || a.name === b.name);
}

/** Sound references retained by a tab's views and navigation history. */
export interface HoldsSounds<S extends HeldSound = HeldSound> {
  inspected: S | null;
  sequence: S | null;
  forwardSequence: S | null;
}

export function heldBy<S extends HeldSound>(tab: HoldsSounds<S>): S[] {
  return [tab.inspected, tab.sequence, tab.forwardSequence].filter((sound): sound is S => sound !== null);
}

/**
 * Clear references to removed sounds from a tab. Details empties and the
 * sequence editor closes. Forward no longer reopens the removed sequence.
 * Return the same object when no references need clearing.
 */
export function tabWithout<S extends HeldSound, T extends HoldsSounds<S>>(tab: T, gone: (sound: S) => boolean): T {
  const drops = (sound: S | null): boolean => sound !== null && gone(sound);
  const dropInspected = drops(tab.inspected);
  const dropSequence = drops(tab.sequence);
  const dropForward = drops(tab.forwardSequence);
  if (!dropInspected && !dropSequence && !dropForward) {
    return tab;
  }

  return {
    ...tab,
    inspected: dropInspected ? null : tab.inspected,
    sequence: dropSequence ? null : tab.sequence,
    forwardSequence: dropForward ? null : tab.forwardSequence,
  };
}
