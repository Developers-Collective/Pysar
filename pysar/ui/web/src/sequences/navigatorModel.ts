import type { SequenceFlowLabel } from '../../shared/sequences';

// Pure logic behind the editor's label outline (SequenceNavigator.tsx). Covers the list order,
// the label a line belongs to and the hint texts.

/** A label's role in the code, shown by its icon and hint.

    'label' is a stored label that nothing jumps to but sounds can start at. */
export type LabelKind = 'call' | 'loop' | 'branch' | 'track' | 'label';

/** Classifies a label by its flow kind and the lines that reach it.

    A branch only ever reached from below is a loop. */
export function labelKind(label: Pick<SequenceFlowLabel, 'kind'> & { line: number }, from: readonly { line: number }[]): LabelKind {
  if (label.kind === 'call') return 'call';
  if (label.kind === 'track') return 'track';
  if (label.kind === 'label' || label.kind === 'entry') return 'label';
  return from.length > 0 && from.every(each => each.line > label.line) ? 'loop' : 'branch';
}

/** The labels the navigator lists, in order.

    For the entire file that's every label by line. Otherwise only the included labels, with
    `root` first and the rest by line. */
export function outline<T extends Pick<SequenceFlowLabel, 'symbol' | 'included'> & { line: number }>(labels: readonly T[], entire: boolean, root: string | null): T[] {
  const list = labels.filter(label => entire || label.included).sort((a, b) => a.line - b.line);
  const at = entire || root === null ? -1 : list.findIndex(label => label.symbol === root);
  return at > 0 ? [list[at]!, ...list.slice(0, at), ...list.slice(at + 1)] : list;
}

/** The last label at or before `line`, or null above the first. `byLine` must be sorted by line. */
export function labelAtLine<T extends { line: number }>(byLine: readonly T[], line: number): T | null {
  let lo = 0, hi = byLine.length - 1, found: T | null = null;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    if (byLine[mid]!.line <= line) { found = byLine[mid]!; lo = mid + 1; } else hi = mid - 1;
  }
  return found;
}

const listText = (list: readonly string[], last = 'and') => list.length <= 1 ? list.join('') : `${list.slice(0, -1).join(', ')} ${last} ${list.at(-1)}`;

/** Tracks for a hint: "track 0", "tracks 1, 2 & 5", or "9 tracks" past four. */
export function tracksText(list: readonly number[]): string {
  if (list.length === 1) return `track ${list[0]}`;
  return list.length <= 4 ? `tracks ${listText(list.map(String), '&')}` : `${list.length} tracks`;
}

/** Hint for the sounds that start at a label, like "Where A, B and 3 other sounds start". */
export function startsText(sounds: readonly string[]): string {
  const shown = sounds.length > 3 ? [...sounds.slice(0, 2), `${sounds.length - 2} other sounds`] : sounds;
  return `Where ${listText(shown)} ${sounds.length === 1 ? 'starts' : 'start'}`;
}

/** Hint for what reaches a label, like "Subroutine · called 3 times, from SEQ (line 21) and X (lines 40, 52)".

    In `from`, a null name means above every label. The label's own name means within it. */
export function referencesText(kind: LabelKind, name: string, from: readonly { line: number; name: string | null }[], track?: number): string {
  const what = kind === 'call' ? 'Subroutine' : kind === 'loop' ? 'Loop' : kind === 'branch' ? 'Branch'
    : kind === 'track' ? (track === undefined ? 'Track start' : `Start of track ${track}`) : 'Stored label';
  if (!from.length) return `${what} · nothing in the code goes to it`;
  const verb = kind === 'call' ? 'called' : kind === 'loop' ? 'jumped back to' : kind === 'track' ? 'opened' : 'jumped to';
  // Group by containing label, in first-seen order.
  const places = new Map<string, number[]>();
  for (const each of from) {
    const place = each.name === null ? 'the start' : each.name === name ? 'within it' : each.name;
    places.set(place, [...places.get(place) ?? [], each.line]);
  }
  const lines = (list: number[]) => `${list.length === 1 ? 'line' : 'lines'} ${list.slice(0, 3).join(', ')}${list.length > 3 ? ', …' : ''}`;
  const texts = [...places].map(([place, list]) => `${place} (${lines(list)})`);
  const shown = texts.length > 3 ? [...texts.slice(0, 2), `${texts.length - 2} more places`] : texts;
  return `${what} · ${verb}${from.length === 1 ? '' : ` ${from.length} times,`} from ${listText(shown)}`;
}

/** Phrases a bank's storage kind, like "Key split" as "stored as a key split".

    Shown when the program's label names something else. A DS key split with one range over all
    keys plays like its single wave. */
export function storedAs(kind: string): string {
  const acronym = /^[A-Z]{2,}\b/.test(kind);
  const word = acronym ? kind : kind.charAt(0).toLowerCase() + kind.slice(1);
  return `stored as ${!acronym && /^[aeiou]/i.test(word) ? 'an' : 'a'} ${word}`;
}
