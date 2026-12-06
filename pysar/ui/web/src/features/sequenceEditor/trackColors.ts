// One fixed color per track (0-15). styles/tokens.css has them as --track-N-rgb
// for both modes. The piano keys use these dark colours in both modes.
import type { PreviewNoteTrack } from "../../../shared/playback";

const colors = [
  "#bc9ae8",
  "#eda77f",
  "#81c8ae",
  "#86b5ed",
  "#ec94b5",
  "#d6c278",
  "#89d0d5",
  "#caa689",
  "#a6bd76",
  "#c3a2d0",
  "#e48d88",
  "#83b6b8",
  "#a0ade4",
  "#d7afcf",
  "#bea76e",
  "#9cc6d9",
];
export const trackColor = (track: number) => colors[track % colors.length]!;
export const rgbOf = (track: number) =>
  [1, 3, 5].map(at => parseInt(trackColor(track).slice(at, at + 2), 16)) as [number, number, number];

/**
 * A track's CSS rgb() colour in the page's appearance, such as rgb(var(--track)
 * / 9%).
 */
export const trackChannels = (track: number) => `var(--track-${track % colors.length}-rgb)`;
export const hasKey = (mask: string, note: number) =>
  Boolean(parseInt(mask.slice((note >> 3) * 2, (note >> 3) * 2 + 2), 16) & (1 << (note & 7)));
export const keyTracks = (tracks: readonly PreviewNoteTrack[], note: number) =>
  tracks.filter(track => hasKey(track.keys, note)).map(track => track.track);
export function keyGradient(tracks: number[]) {
  return tracks.length
    ? "linear-gradient(90deg, " +
        tracks
          .flatMap((track, i) => [
            `${trackColor(track)} ${(i / tracks.length) * 100}%`,
            `${trackColor(track)} ${((i + 1) / tracks.length) * 100}%`,
          ])
          .join(", ") +
        ")"
    : undefined;
}
