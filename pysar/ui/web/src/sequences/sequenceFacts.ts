import type { CSSProperties } from "react";
import { plural } from "../common";
import type { SequenceDetails, SequenceOverview, SequenceTrackOverview } from "../../shared/sequences";
import { storedAs } from "./navigatorModel";
import { keyName } from "./score/scoreModel";
import { trackChannels } from "./trackColors";

/** The sound's file as kind and number, like "RSEQ 12". */
export const sequenceFileName = (details: SequenceDetails) => details.file ? `${details.file.kind} ${details.file.id}` : "No file";

export const trackStyle = (track: number) => ({ "--track": trackChannels(track) }) as CSSProperties;
export const TRACKS = 16;
// Most tempo changes or programs a hint lists.
export const CHANGES = 12;
export const byNumber = (overview: SequenceOverview) => [...overview.tracks].sort((a, b) => a.track - b.track);
/** The track numbers set in a bit mask. */
export const tracksOf = (mask: number) => Array.from({ length: TRACKS }, (_, track) => track).filter(track => mask & (1 << track));
export const reservedOf = (details: SequenceDetails) => tracksOf(details.allocatedTracks);

/** Label of a program the bank lacks. Its notes play nothing. */
export const NO_INSTRUMENT = "No instrument";

/** Hover hint for a track's lane and instrument row: note range and each program it plays. */
export function trackHint(track: SequenceTrackOverview): string {
  const keys = track.lowKey === null || track.highKey === null ? ""
    : track.lowKey === track.highKey ? `, all ${keyName(track.lowKey)}` : ` from ${keyName(track.lowKey)} to ${keyName(track.highKey)}`;
  return [
    `Track ${track.track}: ${plural(track.notes, "note")}${keys}`,
    ...track.programs.slice(0, CHANGES).map(each => `Program ${each.program}${each.bank ? ` of ${each.bank}` : ", without a bank"}`
      + (each.label === NO_INSTRUMENT ? ": the bank has no instrument there, so its notes play nothing"
        : each.label ? `: ${each.label}${each.stored ? ` · ${storedAs(each.stored)}` : ""}` : "")),
    ...track.programs.length > CHANGES ? [`And ${plural(track.programs.length - CHANGES, "more program")}`] : [],
  ].join("\n");
}
