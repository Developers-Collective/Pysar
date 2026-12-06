import type { CSSProperties } from "react";
import type { SequenceDetails, SequenceOverview, SequenceTrackOverview } from "../../../shared/sequences";
import { plural } from "../../core/wording/words";
import { allocHint, customHint, missingInstrument, noAllocHint, noLabelHint, startFromHint } from "./editorWords";
import { storedAs } from "./navigatorModel";
import { keyName } from "./score/scoreModel";
import { trackChannels } from "./trackColors";

export const hex = (value: number): string => `0x${value.toString(16).toUpperCase()}`;

export const hexOf = (value: number | null): string => (value === null ? "" : hex(value));

/** The sound's file as kind and number, like "RSEQ 12". */
export const sequenceFileName = (details: SequenceDetails) =>
  details.file ? `${details.file.kind} ${details.file.id}` : "No file";

export const trackStyle = (track: number) => ({ "--track": trackChannels(track) }) as CSSProperties;
const TRACKS = 16;

// How many tempo changes or programs a hover hint lists at most. The hint
// counts the rest.
export const CHANGES = 12;
export const byNumber = (overview: SequenceOverview) => [...overview.tracks].sort((a, b) => a.track - b.track);

/** The track numbers set in a bit mask. */
export const tracksOf = (mask: number) =>
  Array.from(
    {
      length: TRACKS,
    },
    (_, track) => track,
  ).filter(track => mask & (1 << track));
export const reservedOf = (details: SequenceDetails) => tracksOf(details.allocatedTracks);

/**
 * Format ascending numbers as runs with en dashes between their endpoints.
 * Separate runs with commas and a final "and", as in "0, 8 and 10". An empty
 * list gives "".
 */
export function numberRanges(numbers: readonly number[]): string {
  const runs: string[] = [];
  let start = 0;
  for (let index = 1; index <= numbers.length; index++) {
    if (index < numbers.length && numbers[index] === numbers[index - 1]! + 1) {
      continue;
    }

    const first = numbers[start]!;
    const last = numbers[index - 1]!;
    runs.push(first === last ? String(first) : `${first}–${last}`);
    start = index;
  }

  if (runs.length < 2) {
    return runs.join("");
  }

  return `${runs.slice(0, -1).join(", ")} and ${runs[runs.length - 1]}`;
}

/**
 * The tracks that a sequence reserves when it starts at label, with a tooltip
 * that says where the reservation comes from.
 *
 * The applied start label uses the archive's own record of the tracks.
 * Another label reserves what the alloc_track there reserves, or track 0
 * alone when the label has none.
 */
export function reservation(details: SequenceDetails, label: string): { tracks: number[]; hint: string } {
  const labels = details.labelTracks;
  const applied = label === "" || label === (details.entryLabel ?? "");
  if (!applied && labels !== undefined) {
    return { tracks: tracksOf(labels[label] ?? 1), hint: startFromHint(label, label in labels) };
  }

  const stored = hex(details.allocatedTracks);
  const source = details.reservedSource;
  let hint: string;
  if (!source || source.label === null) {
    hint = noLabelHint(stored);
  } else if (!source.fromAlloctrack) {
    hint = noAllocHint(source.label);
  } else {
    hint = allocHint(source.label, source.stored ? stored : null);
  }

  // Another tool can leave a record that differs from the alloc_track. The
  // game goes by the record.
  if (source?.custom) {
    hint = `${hint}\n${customHint(stored, source.label ?? "")}`;
  }

  return { tracks: reservedOf(details), hint };
}

/** Label of a program the bank lacks. Its notes play nothing. */
export const NO_INSTRUMENT = "No instrument";

/**
 * The hover hint of a track's lane and instrument row.
 *
 * The first line counts the track's notes and names their range, like
 * "Track 3: 120 notes from C3 to G5". Each further line names one program
 * that the track plays.
 */
export function trackHint(track: SequenceTrackOverview): string {
  const keys =
    track.lowKey === null || track.highKey === null
      ? ""
      : track.lowKey === track.highKey
        ? `, all ${keyName(track.lowKey)}`
        : ` from ${keyName(track.lowKey)} to ${keyName(track.highKey)}`;
  return [
    `Track ${track.track}: ${plural(track.notes, "note")}${keys}`,
    ...track.programs
      .slice(0, CHANGES)
      .map(
        each =>
          `Program ${each.program}${each.bank ? ` of ${each.bank}` : ", without a bank"}` +
          (each.label === NO_INSTRUMENT
            ? missingInstrument
            : each.label
              ? `: ${each.label}${each.stored ? ` (${storedAs(each.stored)})` : ""}`
              : ""),
      ),
    ...(track.programs.length > CHANGES ? [`And ${plural(track.programs.length - CHANGES, "more program")}`] : []),
  ].join("\n");
}
