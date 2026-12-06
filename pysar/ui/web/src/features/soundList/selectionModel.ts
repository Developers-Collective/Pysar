// Selection rules for the sound list. The same selected sound IDs feed Copy
// and drags to other tabs or windows.
//
// Usually only the focused row is selected and picks is null. Cmd-click
// (Ctrl-click on Windows and Linux) toggles a sound. Shift-click and
// Shift+arrows select from the anchor (the last click). Cmd+A (Ctrl+A) selects
// everything. Picks are keyed by sound ID because the list only keeps a few
// pages of rows. The host lists sounds in ID order, so the selection uses that
// order even for rows that are not loaded.

import type { SoundRow } from "../../../shared/archives";
import type { TransferSound } from "../../../shared/pasting";

/**
 * A multi-selection of sounds, keyed by sound ID. Where picks are null, only
 * the focused sound is selected.
 */
export type SoundPicks = ReadonlyMap<number, TransferSound>;

export function transferOf(row: Pick<SoundRow, "sound_id" | "name" | "sound_type">): TransferSound {
  return { soundId: row.sound_id, name: row.name, soundType: row.sound_type };
}

export function inListOrder(picks: SoundPicks): TransferSound[] {
  return [...picks.values()].sort((a, b) => a.soundId - b.soundId);
}

/** Return the highest selected sound ID, or -1 when selection is empty. */
export function lastPicked(picks: SoundPicks): number {
  let last = -1;
  for (const id of picks.keys()) {
    if (id > last) {
      last = id;
    }
  }

  return last;
}

/** Modifiers used to extend or toggle a list selection. */
export interface HeldKeys {
  shiftKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
}

/**
 * Whether keys hold the modifier that toggles a sound: Cmd on macOS and Ctrl
 * elsewhere. On macOS, Control-click is a right click.
 */
export function togglesWith(keys: HeldKeys, platform: string): boolean {
  return platform === "darwin" ? keys.metaKey : keys.ctrlKey && !keys.metaKey;
}

/** Whether a key press is Select All: Cmd+A on macOS and Ctrl+A elsewhere. */
export function selectsAll(event: HeldKeys & { key: string }, platform: string): boolean {
  if (event.key.toLowerCase() !== "a" || event.altKey || event.shiftKey) {
    return false;
  }

  return platform === "darwin" ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
}

/**
 * What a press on a row does to the selection. select is one of these:
 *
 * - "only": select the pressed sound alone. A plain press on an unselected
 *   row does this.
 * - "keep": leave the selection as it is for a drag. A click without a drag
 *   then selects only the pressed sound (clickSelectsOnly), as in Finder.
 * - "toggle": add or remove the pressed sound (Cmd or Ctrl).
 * - "range": replace the selection with the rows from the anchor to the
 *   pressed row (Shift).
 * - "addRange": add the rows from the anchor to the pressed row (Cmd or Ctrl
 *   with Shift).
 * - "none": the press isn't a click on the row (Control-click on macOS).
 *
 * drag is false after a toggle removed the pressed sound.
 */
export interface PressPlan {
  select: "only" | "keep" | "toggle" | "range" | "addRange" | "none";
  drag: boolean;
  clickSelectsOnly: boolean;
}

export function planPress(keys: HeldKeys, platform: string, selected: boolean): PressPlan {
  // Control-click is a right click on macOS. The contextmenu event that
  // follows opens the row's menu. The press itself changes nothing.
  if (platform === "darwin" && keys.ctrlKey && !keys.metaKey) {
    return { select: "none", drag: false, clickSelectsOnly: false };
  }

  const toggle = togglesWith(keys, platform);
  if (keys.shiftKey) {
    return { select: toggle ? "addRange" : "range", drag: true, clickSelectsOnly: false };
  }

  if (toggle) {
    return { select: "toggle", drag: !selected, clickSelectsOnly: false };
  }

  if (selected) {
    return { select: "keep", drag: true, clickSelectsOnly: true };
  }

  return { select: "only", drag: true, clickSelectsOnly: false };
}

// Copy picks to change them. Without picks, start from the focused sound.
function startingFrom(picks: SoundPicks | null, focused: TransferSound | null): Map<number, TransferSound> {
  if (picks) {
    return new Map(picks);
  }

  const next = new Map<number, TransferSound>();
  if (focused) {
    next.set(focused.soundId, focused);
  }

  return next;
}

/**
 * Return picks with sound added, or removed if it was picked.
 *
 * When picks is null, the result starts from the focused sound. Toggling the
 * focused sound itself then leaves an empty selection.
 */
export function toggled(picks: SoundPicks | null, focused: TransferSound | null, sound: TransferSound): SoundPicks {
  const next = startingFrom(picks, focused);
  if (next.has(sound.soundId)) {
    next.delete(sound.soundId);
  } else {
    next.set(sound.soundId, sound);
  }

  return next;
}

/**
 * Return a selection that holds the sounds of range.
 *
 * Without add, range replaces the selection. Pass add to add range to picks.
 * When picks is null, add keeps the focused sound as well.
 */
export function withRange(
  picks: SoundPicks | null,
  focused: TransferSound | null,
  range: readonly TransferSound[],
  add: boolean,
): SoundPicks {
  const next = add ? startingFrom(picks, focused) : new Map<number, TransferSound>();
  for (const sound of range) {
    next.set(sound.soundId, sound);
  }

  return next;
}

/**
 * Tell what to do with picks that may have shrunk to one sound or none.
 *
 * Returns "keep" when picks is null or still holds several sounds. Returns
 * "single" when no sound or only the focused sound is left. The caller then
 * sets picks to null. Otherwise returns the one sound that is left. The
 * caller then focuses that sound alone.
 */
export function settled(picks: SoundPicks | null, focusedId: number | null): "keep" | "single" | TransferSound {
  if (!picks || picks.size > 1) {
    return "keep";
  }

  const only = picks.values().next().value;
  return !only || only.soundId === focusedId ? "single" : only;
}

/**
 * Return the picks whose IDs are in shown. Returns the same object when
 * nothing is dropped.
 */
export function keptShown(picks: SoundPicks, shown: ReadonlySet<number>): SoundPicks {
  for (const id of picks.keys()) {
    if (!shown.has(id)) {
      return new Map([...picks].filter(([each]) => shown.has(each)));
    }
  }

  return picks;
}

/**
 * Return the picks whose IDs are below count, the archive's sound count.
 *
 * The other picks are sounds the archive no longer has, like the sounds that
 * an undone paste removed. Returns the same object when nothing is dropped.
 */
export function keptBelow(picks: SoundPicks, count: number): SoundPicks {
  for (const id of picks.keys()) {
    if (id >= count) {
      return new Map([...picks].filter(([each]) => each < count));
    }
  }

  return picks;
}

/**
 * Return picks without sound. The pick has to match both the sound's ID and
 * its name. A different sound that now has the same ID stays picked. Returns
 * the same object when nothing is dropped.
 */
export function keptWithout(picks: SoundPicks, sound: { sound_id: number; name: string }): SoundPicks {
  if (picks.get(sound.sound_id)?.name !== sound.name) {
    return picks;
  }

  const next = new Map(picks);
  next.delete(sound.sound_id);
  return next;
}

/**
 * Return the first and last index of the rows between anchor and to, like
 * [3, 9]. The smaller index comes first.
 *
 * Without an anchor the range starts at the focused row. Without either, the
 * range holds only the row at to.
 */
export function rangeOf(anchor: number | null, focused: number | null, to: number): [number, number] {
  const from = anchor ?? focused ?? to;
  return from <= to ? [from, to] : [to, from];
}

/** Return the row targeted by a navigation key, or null for other keys. */
export function keyTarget(key: string, current: number | null, total: number, pageRows: number): number | null {
  let next = current ?? 0;
  if (key === "ArrowDown") {
    next = current === null ? 0 : current + 1;
  } else if (key === "ArrowUp") {
    next = current === null ? 0 : current - 1;
  } else if (key === "Home") {
    next = 0;
  } else if (key === "End") {
    next = total - 1;
  } else if (key === "PageDown") {
    next += Math.max(1, pageRows);
  } else if (key === "PageUp") {
    next -= Math.max(1, pageRows);
  } else {
    return null;
  }

  return Math.max(0, Math.min(total - 1, next));
}

/** What the list knows when it checks the player's sound. */
export interface PlaybackFollow {
  /** The list checks for the first time since it showed. */
  first: boolean;

  /** The player's sound or its list place changed since the last check. */
  moved: boolean;

  /** The list has a selected sound, also one it only just restored. */
  selected: boolean;

  /** The user is building a selection of several sounds. */
  picking: boolean;

  /** The player's sound is loading, playing or paused. */
  active: boolean;
}

/**
 * Whether the list selects the player's sound.
 *
 * The list follows a player that moved on by itself, like with Next and
 * Autoplay, and it takes the player's sound when it has no selection of its
 * own. It keeps a selection of several sounds. A list that only just showed
 * also keeps its selection over a sound that ended in the player.
 */
export function followsPlayback({ first, moved, selected, picking, active }: PlaybackFollow): boolean {
  if (picking || (!moved && selected)) {
    return false;
  }

  return !(first && selected && !active);
}
