import type { PastePlan, PasteSoundPlan, SequenceTrack } from "../../shared/pasting";
import type { SoundChoice } from "./pasteChoices";

// Pure layout logic for mixing a sequence's tracks into a stream's stereo tracks.

/** Maps each sequence track to a stream track or to none.

    Stream tracks are stereo pairs the game can fade independently. places covers every
    track the host reported (desktop.getSequenceTracks), in sequence order. */
export interface StreamLayout {
  /** Number of stream tracks. Empty ones are removed by compactLayout, except the last one
      when every track is left out (a layoutProblem). */
  count: number;
  places: readonly TrackPlace[];
}

export interface TrackPlace {
  /** SequenceTrack.track. */
  track: number;
  /** 0-based stream track index, null if left out. */
  place: number | null;
}

/** Every track left out, or more stream tracks than the target allows. */
export type LayoutProblem = { kind: "nothing" } | { kind: "over"; limit: number };

/** A one-click layout (layoutPresets). */
export interface LayoutPreset {
  id: "all" | "each" | "drums";
  label: string;
  layout: StreamLayout;
  /** Tooltip text. */
  hint: string;
  /** Why it doesn't apply to this sequence and target, else null. */
  unavailable: string | null;
}

/** Max stream tracks for the target: 1 on the DS, 4 on the 3DS, 8 on the Wii and Wii U.
    Defaults to 1 if the plan doesn't say. */
export function streamTrackLimit(plan: PastePlan): number {
  const tracks = plan.streamLimits?.tracks;
  return typeof tracks === "number" && Number.isFinite(tracks) && tracks >= 1 ? Math.floor(tracks) : 1;
}

/** True for a sequence that becomes a stream. */
export function laysOutTracks(sound: PasteSoundPlan, choice: SoundChoice): boolean {
  return sound.soundType === "SEQ" && choice.kind === "STRM";
}

/** Every track in stream track 0. The host's default. */
export function allInOne(tracks: readonly SequenceTrack[]): StreamLayout {
  return { count: 1, places: tracks.map(({ track }) => ({ track, place: 0 })) };
}

/** One stream track per track that plays notes, in sequence order.

    Tracks with no notes go into track 0. They're silent but may still control the other
    tracks. Past the limit, the first limit − 1 get their own track and the rest share the
    last. */
export function oneEach(tracks: readonly SequenceTrack[], limit = Number.POSITIVE_INFINITY): StreamLayout {
  const last = Math.max(1, limit) - 1;
  let next = 0;
  const places = tracks.map(({ track, notes }) => ({ track, place: notes > 0 ? Math.min(next++, last) : 0 }));
  return { count: Math.max(1, Math.min(next, last + 1)), places };
}

/** Drums in stream track 1, everything else in 0. */
export function drumsApart(tracks: readonly SequenceTrack[]): StreamLayout {
  return { count: 2, places: tracks.map(({ track, notes, drums }) => ({ track, place: drums && notes > 0 ? 1 : 0 })) };
}

/** The presets for a sequence: All in one, One each and Drums apart, each with an
    unavailable reason where it doesn't apply. */
export function layoutPresets(tracks: readonly SequenceTrack[], limit: number, platform: string): LayoutPreset[] {
  const playing = tracks.filter(track => track.notes > 0);
  const drums = playing.filter(track => track.drums);
  const room = `${platform} streams have ${limit === 1 ? "one track" : `${limit} tracks at most`}`;
  const over = limit >= 2 && playing.length > limit;
  return [
    { id: "all", label: "All in one", layout: allInOne(tracks), hint: "Every track mixed into one stereo track, as it's made by default", unavailable: null },
    { id: "each", label: over ? `One each (first ${limit})` : "One each", layout: oneEach(tracks, limit),
      hint: over ? `${room}: the first ${limit - 1} of its ${playing.length} tracks that play notes each on a stream track of its own, the other ${playing.length - limit + 1} together on stream track ${limit}`
        : "Each track that plays notes on a stream track of its own",
      unavailable: limit < 2 ? room : playing.length < 2 ? `${playing.length ? "Only one" : "None"} of its tracks plays notes` : null },
    { id: "drums", label: "Drums apart", layout: drumsApart(tracks), hint: "The drums on stream track 2 and the rest on 1, for the game to fade in and out by themselves",
      unavailable: limit < 2 ? room : !drums.length ? "None of its tracks plays drums"
        : drums.length === playing.length ? "All of its tracks that play notes play drums" : null },
  ];
}

/** Which preset the layout matches, if any. A null layout is "all". */
export function presetOf(layout: StreamLayout | null, tracks: readonly SequenceTrack[], limit: number, platform: string): LayoutPreset["id"] | null {
  if (!layout) return "all";
  return layoutPresets(tracks, limit, platform).find(preset => !preset.unavailable && sameLayout(preset.layout, layout))?.id ?? null;
}

/** Same track count and same place for every track, regardless of order. */
export function sameLayout(a: StreamLayout, b: StreamLayout): boolean {
  if (a === b) return true;
  if (a.count !== b.count || a.places.length !== b.places.length) return false;
  const places = new Map(a.places.map(each => [each.track, each.place]));
  return b.places.every(each => places.has(each.track) && places.get(each.track) === each.place);
}

/** True for the default layout (null, or everything in one track). */
export function isAllInOne(layout: StreamLayout | null): boolean {
  return !layout || (layout.count === 1 && layout.places.every(each => each.place === 0));
}

/** The track's place. Tracks missing from the layout default to 0 like the host does. */
export function placeOf(layout: StreamLayout | null, track: number): number | null {
  if (!layout) return 0;
  const found = layout.places.find(each => each.track === track);
  return found ? found.place : 0;
}

/** Puts a track into an existing place or leaves it out (null). Returns layout unchanged
    for an invalid place. */
export function placeTrack(layout: StreamLayout, track: number, place: number | null): StreamLayout {
  if (place !== null && (place < 0 || place >= layout.count)) return layout;
  if (!layout.places.some(each => each.track === track) || placeOf(layout, track) === place) return layout;
  return { count: layout.count, places: layout.places.map(each => each.track === track ? { track, place } : each) };
}

/** Appends an empty stream track if the limit allows. Only an intermediate step for
    moveTrack, since compactLayout removes empty tracks. */
export function addStreamTrack(layout: StreamLayout, limit: number): StreamLayout {
  return layout.count < limit ? { count: layout.count + 1, places: layout.places } : layout;
}

/** Removes empty stream tracks and renumbers the rest. Keeps one track when everything is
    left out. Returns layout itself when nothing is empty. */
export function compactLayout(layout: StreamLayout): StreamLayout {
  const used = new Set<number>();
  for (const { place } of layout.places) if (place !== null && place >= 0 && place < layout.count) used.add(place);
  if (used.size === layout.count) return layout;
  if (!used.size) return layout.count === 1 ? layout : { count: 1, places: layout.places };
  const moved = new Map<number, number>();
  for (let place = 0; place < layout.count; place++) if (used.has(place)) moved.set(place, moved.size);
  return { count: moved.size, places: layout.places.map(({ track, place }) => ({ track, place: place === null ? null : moved.get(place) ?? 0 })) };
}

/** Places in the panel's column order: each stream track, the "next" one if the limit
    allows, then Leave out (null). */
export function cellPlaces(layout: StreamLayout, limit: number): (number | null)[] {
  const places: (number | null)[] = Array.from({ length: layout.count }, (_, place) => place);
  if (layout.count < limit) places.push(layout.count);
  places.push(null);
  return places;
}

/** Moves a track to place. place equal to layout.count adds a stream track if the limit
    allows. Emptied stream tracks are compacted away. Returns layout itself for an invalid
    place or a no-op. */
export function moveTrack(layout: StreamLayout, track: number, place: number | null, limit: number): StreamLayout {
  const grown = place === layout.count ? addStreamTrack(layout, limit) : layout;
  const placed = placeTrack(grown, track, place);
  if (placed === grown) return layout;
  const moved = compactLayout(placed);
  return sameLayout(moved, layout) ? layout : moved;
}

/** Arrow-key move through cellPlaces, wrapping from Leave out to the first.

    Skips places that change nothing. A track alone in the last stream track goes to Leave
    out instead of "next". Moving it to "next" would compact back to where it was. */
export function steppedLayout(layout: StreamLayout, track: number, limit: number, step: 1 | -1): StreamLayout {
  const places = cellPlaces(layout, limit);
  const at = Math.max(0, places.indexOf(placeOf(layout, track)));
  for (let turn = 1; turn < places.length; turn++) {
    const place = places[(((at + step * turn) % places.length) + places.length) % places.length];
    if (place === undefined) continue;
    const moved = moveTrack(layout, track, place, limit);
    if (moved !== layout) return moved;
  }
  return layout;
}

/** Maps a digit key to a place. 1 to 9 pick a stream track or the next one, 0 is Leave out
    (null). Undefined for other keys and for numbers out of range. */
export function keyPlace(layout: StreamLayout, key: string, limit: number): number | null | undefined {
  if (key === "0") return null;
  if (!/^[1-9]$/.test(key)) return undefined;
  const place = Number(key) - 1;
  return place < layout.count || (place === layout.count && place < limit) ? place : undefined;
}

/** Removes stream track index. Its tracks move to track 0 and later ones shift down. The last
    remaining stream track can't be removed. */
export function removeStreamTrack(layout: StreamLayout, index: number): StreamLayout {
  if (layout.count <= 1 || index < 0 || index >= layout.count) return layout;
  const places = layout.places.map(({ track, place }) => ({
    track, place: place === null ? null : place === index ? 0 : place > index ? place - 1 : place,
  }));
  return { count: layout.count - 1, places };
}

/** Moves every left-out track into stream track 0. For the DS's one-track streams. */
export function includeAll(layout: StreamLayout): StreamLayout {
  if (layout.places.every(each => each.place !== null)) return layout;
  return { count: layout.count, places: layout.places.map(each => each.place === null ? { track: each.track, place: 0 } : each) };
}

/** Fits layout to the sequence's current tracks and the target's limit.

    New tracks go into track 0. Tracks the sequence no longer has are dropped. Places past
    the limit collapse into the last track, then the result is compacted. tracks null keeps
    the layout's own track list. Returns layout itself when nothing changes. */
export function fittedLayout(layout: StreamLayout, tracks: readonly SequenceTrack[] | null, limit: number): StreamLayout {
  const count = Math.max(1, Math.min(layout.count, limit));
  const known = new Map(layout.places.map(each => [each.track, each.place]));
  const order = tracks ? tracks.map(each => each.track) : layout.places.map(each => each.track);
  const places = order.map(track => {
    const place = known.has(track) ? known.get(track) ?? null : 0;
    return { track, place: place === null ? null : Math.min(place, count - 1) };
  });
  const fitted = compactLayout({ count, places });
  return fitted.count === layout.count && fitted.places.length === layout.places.length
    && fitted.places.every((each, index) => each.track === layout.places[index]?.track && each.place === layout.places[index]?.place) ? layout : fitted;
}

/** The layout's blocking problem, or null. */
export function layoutProblem(layout: StreamLayout | null, limit: number): LayoutProblem | null {
  if (!layout) return null;
  if (layout.places.every(each => each.place === null)) return { kind: "nothing" };
  return layout.count > limit ? { kind: "over", limit } : null;
}

/** 1-based numbers of stream tracks holding only tracks with no notes.

    Only a warning. Such tracks may still control the others, so the paste can go ahead. */
export function silentStreamTracks(layout: StreamLayout, tracks: readonly SequenceTrack[]): number[] {
  const notes = new Map(tracks.map(each => [each.track, each.notes]));
  const silent: number[] = [];
  for (let place = 0; place < layout.count; place++) {
    const going = layout.places.filter(each => each.place === place);
    // Treat unknown tracks as playing.
    if (going.length && going.every(each => (notes.get(each.track) ?? 1) === 0)) silent.push(place + 1);
  }
  return silent;
}

/** The panel's warning for silentStreamTracks. */
export function silenceText(silent: readonly number[], count: number): string {
  const [one] = silent;
  if (count <= 1) return "No selected tracks play notes. The stream will be silent.";
  return silent.length === 1 && one !== undefined ? `Stream track ${one} will be silent.`
    : `Stream tracks ${andList(silent.map(String))} will be silent.`;
}

export function layoutProblemText(problem: LayoutProblem): string {
  return problem.kind === "nothing" ? "No tracks selected. Select a track."
    : `Too many tracks. Reduce to ${problem.limit} or fewer.`;
}

/** PasteSoundChoice.streamTracks for the host. Undefined for the default layout, so the
    request matches one that never touched the layout. */
export function streamTracksOf(layout: StreamLayout | null): number[][] | undefined {
  if (!layout || isAllInOne(layout)) return undefined;
  return Array.from({ length: layout.count }, (_, place) => layout.places.filter(each => each.place === place).map(each => each.track));
}

/** The Tracks button summary, like "Drums apart" or "1 stream track · 9 of 12 tracks". tracks
    is null until the host reports them. */
export function layoutSummary(layout: StreamLayout | null, tracks: readonly SequenceTrack[] | null, limit: number, platform: string): string {
  const total = layout?.places.length ?? 0;
  const going = layout?.places.filter(each => each.place !== null).length ?? 0;
  if (limit <= 1) return !layout || going === total ? "All tracks" : `${going} of ${total} tracks`;
  if (isAllInOne(layout) || !layout) return "All in one";
  const streams = `${layout.count} stream ${layout.count === 1 ? "track" : "tracks"}`;
  if (going < total) return `${streams} · ${going} of ${total} tracks`;
  const preset = tracks ? presetOf(layout, tracks, limit, platform) : null;
  return preset === "drums" ? "Drums apart" : preset === "each" ? `One each · ${streams}` : streams;
}

/** "2", "2 and 3", "2, 3 and 4". */
function andList(words: readonly string[]): string {
  if (words.length <= 1) return words.join("");
  return `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}`;
}
