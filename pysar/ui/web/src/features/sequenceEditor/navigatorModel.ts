// Order sequence labels and group them into outline rows by track. Also finds
// the label containing a source line and formats navigation hints.

import type { SequenceFlowLabel } from "../../../shared/sequences";
import { noun } from "../../core/wording/words";
import { UNUSED_LABEL } from "./editorWords";

/**
 * A label's role in the code, shown by its icon and hint.
 *
 * 'label' is a stored label that nothing jumps to but sounds can start at.
 */
export type LabelKind = "call" | "loop" | "branch" | "track" | "label";

/**
 * Classifies a label by its flow kind and the lines that reach it.
 *
 * A branch only ever reached from below is a loop.
 */
export function labelKind(
  label: Pick<SequenceFlowLabel, "kind"> & { line: number },
  from: readonly { line: number }[],
): LabelKind {
  if (label.kind === "call") {
    return "call";
  }

  if (label.kind === "track") {
    return "track";
  }

  if (label.kind === "label" || label.kind === "entry") {
    return "label";
  }

  return from.length > 0 && from.every(each => each.line > label.line) ? "loop" : "branch";
}

/**
 * The labels the navigator lists, in order.
 *
 * For the entire file, that's every label by line. Otherwise the list holds
 * only the labels of the shown sequence. Its first label is `root`, the label
 * that the sequence starts at. The rest follow by line.
 */
export function outline<T extends Pick<SequenceFlowLabel, "symbol" | "included"> & { line: number }>(
  labels: readonly T[],
  entire: boolean,
  root: string | null,
): T[] {
  const list = labels.filter(label => entire || label.included).sort((a, b) => a.line - b.line);
  const at = entire || root === null ? -1 : list.findIndex(label => label.symbol === root);
  return at > 0 ? [list[at]!, ...list.slice(0, at), ...list.slice(at + 1)] : list;
}

/** A group of labels that tracks play: one track's number, or 'shared'. */
export type TrackGroup = number | "shared";

/**
 * The part of the outline that a label goes in.
 *
 * 'start' holds the labels that the sound or the editor starts at and the
 * labels that no track plays. A number holds the labels that only that track
 * plays. 'shared' holds the labels that several tracks play.
 */
export type LabelGroup = "start" | TrackGroup;

/**
 * The group of a label, given the tracks that play it. Pass start for a label
 * that the sound or the editor starts at. Such a label goes in 'start' even
 * when tracks play it.
 */
export function labelGroup(tracks: readonly number[] | undefined, start: boolean): LabelGroup {
  if (start || !tracks?.length) {
    return "start";
  }

  return tracks.length === 1 ? tracks[0]! : "shared";
}

/** A group of the outline and its labels. */
export interface OutlineGroup<T> {
  group: LabelGroup;
  labels: T[];
}

// The 'shared' group sorts after every track number.
const groupRank = (group: LabelGroup): number =>
  group === "start" ? -1 : group === "shared" ? Number.MAX_SAFE_INTEGER : group;

/**
 * Split the labels of the outline into groups.
 *
 * The 'start' group comes first. One group per track follows in the order of
 * the track numbers. The 'shared' group comes last. A group without labels is
 * left out. Within a group the labels keep the order they have in `labels`.
 *
 * `labelTracks` gives the tracks that play each label, by symbol. `starts`
 * holds the symbols of the labels that the sound and the editor start at.
 */
export function groupOutline<T extends { symbol: string }>(
  labels: readonly T[],
  labelTracks: ReadonlyMap<string, readonly number[]>,
  starts: ReadonlySet<string>,
): OutlineGroup<T>[] {
  const groups = new Map<LabelGroup, T[]>();
  for (const label of labels) {
    const group = labelGroup(labelTracks.get(label.symbol), starts.has(label.symbol));
    const list = groups.get(group);
    if (list) {
      list.push(label);
    } else {
      groups.set(group, [label]);
    }
  }

  return [...groups]
    .map(([group, list]) => ({ group, labels: list }))
    .sort((a, b) => groupRank(a.group) - groupRank(b.group));
}

/**
 * Whether a track group shows its labels.
 *
 * The user's choice for the group wins. Without a choice, a group is folded
 * unless it is one of the `shown` groups. Those are the groups that hold the
 * cursor's label and the label that the editor plays from.
 */
export function isGroupOpen(
  group: TrackGroup,
  shown: readonly (LabelGroup | null)[],
  choices: ReadonlyMap<TrackGroup, boolean>,
): boolean {
  return choices.get(group) ?? shown.includes(group);
}

/** A row of the grouped outline. The navigator adds a label's details. */
export type OutlineRow<T> =
  /** The caption over the start labels or over the track groups. */
  | { type: "caption"; caption: "start" | "tracks" }

  /**
   * A track group's header. count is the number of labels in the group.
   * lead is its first label by line, where the track starts.
   */
  | {
      type: "group";
      group: TrackGroup;
      count: number;
      open: boolean;
      lead: T | null;
    }

  /** A label. grouped is true for a label inside a track group. */
  | {
      type: "label";
      label: T;
      grouped: boolean;
    };

/**
 * The rows of a grouped outline, in order.
 *
 * The labels of the 'start' group come first, under a "Start" caption. A
 * "Tracks" caption follows. Then each track group has a header row, and an
 * open group's labels follow its header.
 *
 * When every label is in the 'start' group, the rows are the labels alone.
 * There is no caption then.
 */
export function outlineRows<T>(
  groups: readonly OutlineGroup<T>[],
  open: (group: TrackGroup) => boolean,
): OutlineRow<T>[] {
  const rows: OutlineRow<T>[] = [];
  const byTrack = groups.some(each => each.group !== "start");
  let tracksCaptioned = false;
  for (const { group, labels } of groups) {
    if (group === "start") {
      if (byTrack) {
        rows.push({ type: "caption", caption: "start" });
      }

      for (const label of labels) {
        rows.push({ type: "label", label, grouped: false });
      }
      continue;
    }

    if (!tracksCaptioned) {
      rows.push({ type: "caption", caption: "tracks" });
      tracksCaptioned = true;
    }

    const opened = open(group);
    rows.push({ type: "group", group, count: labels.length, open: opened, lead: labels[0] ?? null });
    if (opened) {
      for (const label of labels) {
        rows.push({ type: "label", label, grouped: true });
      }
    }
  }

  return rows;
}

/**
 * The index of the row nearest `index` that can take keyboard focus.
 *
 * A caption row can't take focus. The search goes in `direction` first, 1 for
 * down and -1 for up. When the list ends before a row that can take focus,
 * the search turns back. An index past either end counts as that end.
 *
 * Returns -1 when no row can take focus.
 */
export function nearestStop(rows: readonly { type: string }[], index: number, direction: 1 | -1): number {
  const from = Math.max(0, Math.min(rows.length - 1, index));
  for (let at = from; at >= 0 && at < rows.length; at += direction) {
    if (rows[at]!.type !== "caption") {
      return at;
    }
  }

  for (let at = from - direction; at >= 0 && at < rows.length; at -= direction) {
    if (rows[at]!.type !== "caption") {
      return at;
    }
  }

  return -1;
}

/**
 * The name without the prefix that all names of the outline share, like
 * "Track_0" for "SMF_earth_Track_0" and the prefix "SMF_earth_". A name stays
 * whole when it doesn't start with the prefix or when it is the prefix alone.
 */
export function withoutPrefix(name: string, prefix: string): string {
  return prefix && name.length > prefix.length && name.startsWith(prefix) ? name.slice(prefix.length) : name;
}

/**
 * The last label at or before `line`, or null above the first. `byLine` must be
 * sorted by line.
 */
export function labelAtLine<T extends { line: number }>(byLine: readonly T[], line: number): T | null {
  let lo = 0;
  let hi = byLine.length - 1;
  let found: T | null = null;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    if (byLine[mid]!.line <= line) {
      found = byLine[mid]!;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return found;
}

const listText = (list: readonly string[], last = "and") =>
  list.length <= 1 ? list.join("") : `${list.slice(0, -1).join(", ")} ${last} ${list.at(-1)}`;

/** Tracks for a hint: "track 0", "tracks 1, 2 & 5", or "9 tracks" past four. */
export function tracksText(list: readonly number[]): string {
  if (list.length === 1) {
    return `track ${list[0]}`;
  }

  return list.length <= 4 ? `tracks ${listText(list.map(String), "&")}` : `${list.length} tracks`;
}

/**
 * Hint for the sounds that start at a label, like "Where A, B and 3 other
 * sounds start".
 */
export function startsText(sounds: readonly string[]): string {
  const shown = sounds.length > 3 ? [...sounds.slice(0, 2), `${sounds.length - 2} other sounds`] : sounds;
  return `Where ${listText(shown)} ${sounds.length === 1 ? "starts" : "start"}`;
}

/**
 * Hint for what reaches a label, like "Subroutine: called 3 times, from SEQ
 * (line 21) and X (lines 40, 52)".
 *
 * `from` holds the lines that reach the label. Each line comes with the name
 * of the label that contains it. A null name means that the line sits above
 * every label. A name equal to `name` means that the line sits within the
 * label itself.
 *
 * Pass track for the start label of a track. The hint then names the track.
 */
export function referencesText(
  kind: LabelKind,
  name: string,
  from: readonly { line: number; name: string | null }[],
  track?: number,
): string {
  const what =
    kind === "call"
      ? "Subroutine"
      : kind === "loop"
        ? "Loop"
        : kind === "branch"
          ? "Branch"
          : kind === "track"
            ? track === undefined
              ? "Track start"
              : `Start of track ${track}`
            : "Stored label";
  if (!from.length) {
    return UNUSED_LABEL(what);
  }

  const verb =
    kind === "call" ? "called" : kind === "loop" ? "jumped back to" : kind === "track" ? "opened" : "jumped to";

  // Group by containing label, in first-seen order.
  const places = new Map<string, number[]>();
  for (const each of from) {
    const place = each.name === null ? "the start" : each.name === name ? "within it" : each.name;
    places.set(place, [...(places.get(place) ?? []), each.line]);
  }
  const lines = (list: number[]) =>
    `${noun(list.length, "line")} ${list.slice(0, 3).join(", ")}${list.length > 3 ? ", …" : ""}`;
  const texts = [...places].map(([place, list]) => `${place} (${lines(list)})`);
  const shown = texts.length > 3 ? [...texts.slice(0, 2), `${texts.length - 2} more places`] : texts;
  return `${what}: ${verb}${from.length === 1 ? "" : ` ${from.length} times,`} from ${listText(shown)}`;
}

/**
 * The phrase for a bank's storage kind: "Key split" becomes "stored as a key
 * split".
 *
 * Shown when the program's label names something else. A DS key split with one
 * range over all keys plays like its single wave.
 */
export function storedAs(kind: string): string {
  const acronym = /^[A-Z]{2,}\b/.test(kind);
  const word = acronym ? kind : kind.charAt(0).toLowerCase() + kind.slice(1);
  return `stored as ${!acronym && /^[aeiou]/i.test(word) ? "an" : "a"} ${word}`;
}
