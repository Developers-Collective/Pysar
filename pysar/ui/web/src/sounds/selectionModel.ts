import type { SoundRow } from "../../shared/archives";
import type { TransferSound } from "../../shared/pasting";

// Multi-selection rules for the sound list (SoundList). The selection feeds Edit > Copy
// (soundSelection.ts) and drags to other tabs or windows (pasting/useSoundDrag.ts).
//
// Usually only the focused row is selected and picks is null. ⌘-click (Ctrl-click on Windows
// and Linux) toggles a sound. Shift-click and Shift+arrows select from the anchor (the last
// click). ⌘A (Ctrl+A) selects everything. Picks are keyed by sound id because the list only
// keeps a few pages of rows. The host always lists sounds in id order
// (archives/sound_list.py), so id order is list order.

/** A multi-selection by sound id. null stands for the focused sound alone. */
export type SoundPicks = ReadonlyMap<number, TransferSound>;

export function transferOf(row: Pick<SoundRow, "sound_id" | "name" | "sound_type">): TransferSound {
  return { soundId: row.sound_id, name: row.name, soundType: row.sound_type };
}

export function inListOrder(picks: SoundPicks): TransferSound[] {
  return [...picks.values()].sort((a, b) => a.soundId - b.soundId);
}

/** The highest picked id, or -1 */
export function lastPicked(picks: SoundPicks): number {
  let last = -1;
  for (const id of picks.keys()) if (id > last) last = id;
  return last;
}

export interface HeldKeys { shiftKey: boolean; ctrlKey: boolean; metaKey: boolean; altKey: boolean }

/** ⌘ on macOS, Ctrl elsewhere. Control-click is a right click on macOS. */
export function togglesWith(keys: HeldKeys, platform: string): boolean {
  return platform === "darwin" ? keys.metaKey : keys.ctrlKey && !keys.metaKey;
}

export function selectsAll(event: HeldKeys & { key: string }, platform: string): boolean {
  if (event.key.toLowerCase() !== "a" || event.altKey || event.shiftKey) return false;
  return platform === "darwin" ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
}

/** What a press on a row does to the selection.

    - "only": select that sound alone (plain press on an unselected row).
    - "keep": leave the selection for a drag. A click without a drag then selects only that
      sound (clickSelectsOnly), as in Finder.
    - "toggle": add or remove the sound (⌘ or Ctrl).
    - "range": replace the selection with anchor to row (Shift).
    - "addRange": add anchor to row (⌘ or Ctrl with Shift).
    - "none": not a click on the row (Control-click on macOS).

    drag is false after a toggle removed the sound. */
export interface PressPlan {
  select: "only" | "keep" | "toggle" | "range" | "addRange" | "none";
  drag: boolean;
  clickSelectsOnly: boolean;
}

export function planPress(keys: HeldKeys, platform: string, selected: boolean): PressPlan {
  // Control-click is a right click on macOS and the list has no context menu.
  if (platform === "darwin" && keys.ctrlKey && !keys.metaKey) return { select: "none", drag: false, clickSelectsOnly: false };
  const toggle = togglesWith(keys, platform);
  if (keys.shiftKey) return { select: toggle ? "addRange" : "range", drag: true, clickSelectsOnly: false };
  if (toggle) return { select: "toggle", drag: !selected, clickSelectsOnly: false };
  if (selected) return { select: "keep", drag: true, clickSelectsOnly: true };
  return { select: "only", drag: true, clickSelectsOnly: false };
}

function startingFrom(picks: SoundPicks | null, focused: TransferSound | null): Map<number, TransferSound> {
  return new Map(picks ?? (focused ? [[focused.soundId, focused]] : []));
}

/** Toggles a sound. With picks null the result starts from the focused sound, so toggling the
    focused sound itself leaves nothing. */
export function toggled(picks: SoundPicks | null, focused: TransferSound | null, sound: TransferSound): SoundPicks {
  const next = startingFrom(picks, focused);
  if (next.has(sound.soundId)) next.delete(sound.soundId);
  else next.set(sound.soundId, sound);
  return next;
}

export function withRange(picks: SoundPicks | null, focused: TransferSound | null, range: readonly TransferSound[], add: boolean): SoundPicks {
  const next = add ? startingFrom(picks, focused) : new Map<number, TransferSound>();
  for (const sound of range) next.set(sound.soundId, sound);
  return next;
}

/** Normalizes a selection that has shrunk to one sound or none.

    @returns "keep" for several sounds or picks already null. "single" when only the focused
      sound is left, so picks should become null. Otherwise the remaining sound, to be focused
      alone. */
export function settled(picks: SoundPicks | null, focusedId: number | null): "keep" | "single" | TransferSound {
  if (!picks || picks.size > 1) return "keep";
  const only = picks.values().next().value;
  return !only || only.soundId === focusedId ? "single" : only;
}

/** Keeps only picks in shown. Returns the same object when nothing is dropped. */
export function keptShown(picks: SoundPicks, shown: ReadonlySet<number>): SoundPicks {
  for (const id of picks.keys()) {
    if (!shown.has(id)) return new Map([...picks].filter(([each]) => shown.has(each)));
  }
  return picks;
}

/** Drops picks past the archive's sound count, like sounds an undone paste removed
    (soundPresence.ts). Returns the same object when nothing is dropped. */
export function keptBelow(picks: SoundPicks, count: number): SoundPicks {
  for (const id of picks.keys()) {
    if (id >= count) return new Map([...picks].filter(([each]) => each < count));
  }
  return picks;
}

/** Drops one sound matched by id and name. Another sound at the same index stays. Returns the
    same object when nothing is dropped. */
export function keptWithout(picks: SoundPicks, sound: { sound_id: number; name: string }): SoundPicks {
  if (picks.get(sound.sound_id)?.name !== sound.name) return picks;
  const next = new Map(picks);
  next.delete(sound.sound_id);
  return next;
}

/** [first, last] from anchor to to. Falls back to the focused row, then to to alone. */
export function rangeOf(anchor: number | null, focused: number | null, to: number): [number, number] {
  const from = anchor ?? focused ?? to;
  return from <= to ? [from, to] : [to, from];
}

/** The row a navigation key moves focus to, or null for other keys */
export function keyTarget(key: string, current: number | null, total: number, pageRows: number): number | null {
  let next = current ?? 0;
  if (key === "ArrowDown") next = current === null ? 0 : current + 1;
  else if (key === "ArrowUp") next = current === null ? 0 : current - 1;
  else if (key === "Home") next = 0;
  else if (key === "End") next = total - 1;
  else if (key === "PageDown") next += Math.max(1, pageRows);
  else if (key === "PageUp") next -= Math.max(1, pageRows);
  else return null;
  return Math.max(0, Math.min(total - 1, next));
}

/** Footer text: the sound's name for one, a count for more */
export function selectionLabel(picks: SoundPicks | null, focusedName: string | null): string | null {
  if (!picks) return focusedName;
  if (picks.size === 1) return picks.values().next().value!.name;
  return picks.size ? `${picks.size.toLocaleString("en-US")} sounds selected` : "No sounds selected";
}

/** Footer hint for a multi-selection, replacing the navigation keys. null for one or none. */
export function selectionHint(picks: SoundPicks | null, platform: string): string | null {
  if (!picks || picks.size < 2) return null;
  return `${platform === "darwin" ? "⌘C" : "Ctrl+C"} to copy · drag onto a tab to paste`;
}
