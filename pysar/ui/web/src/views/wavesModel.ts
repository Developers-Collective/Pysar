import type { WaveArchiveSummary, WaveList, WavePeaks, WaveRegionUse, WaveRow } from "../../shared/waves";
import { formatPlaybackTime } from "../sounds/playerTime";
import { writeChip } from "../sounds/soundSearch";
import { plural } from "../common";

// Pure helpers for the Waves view (WavesView.tsx) over the host's wave list (shared/waves.ts).

/** Stable key for keeping a wave selected as the list changes */
export const waveKey = (wave: { archive: number; index: number }) => `${wave.archive}/${wave.index}`;

/** A codec name lowercased, with and without punctuation. "dspadpcm" and "dsp" both find
    DSP-ADPCM. */
function codecWords(codec: string): string {
  const lower = codec.toLowerCase();
  return `${lower} ${lower.replace(/[^a-z0-9]/g, "")}`;
}

/** Text a wave is searched by: its name, its wave archive's label and name, and its codec. The
    label may be the bank or wave sound that plays from the archive. */
export function searchText(wave: WaveRow, archive: WaveArchiveSummary | undefined): string {
  return [wave.name ?? "", archive?.label ?? "", archive?.name ?? "", codecWords(wave.codec)].join("\n").toLowerCase();
}

/** Waves matching every word of query in any case. An empty query keeps all. */
export function filterWaves(list: WaveList, query: string): WaveRow[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return list.waves;
  return list.waves.filter(wave => {
    const text = searchText(wave, list.archives[wave.archive]);
    return words.every(word => text.includes(word));
  });
}

/** A length or a time, like 0:01.25 */
export const formatSeconds = (seconds: number) => formatPlaybackTime(seconds);

/** Length of one pass through the wave */
export function formatLength(wave: Pick<WaveRow, "samples" | "sampleRate">): string {
  return wave.sampleRate > 0 ? formatSeconds(wave.samples / wave.sampleRate) : "—";
}

/** Loop range like 0:00.12–0:01.00, or "—" without a loop */
export function formatLoop(wave: Pick<WaveRow, "loop" | "sampleRate">): string {
  if (!wave.loop || wave.sampleRate <= 0) return "—";
  return `${formatSeconds(wave.loop[0] / wave.sampleRate)}–${formatSeconds(wave.loop[1] / wave.sampleRate)}`;
}

/** Like 32 kHz or 22.05 kHz */
export function formatRate(hertz: number): string {
  if (hertz <= 0) return "—";
  const kilo = Math.round(hertz / 10) / 100;
  return `${kilo.toLocaleString("en-US", { maximumFractionDigits: 2 })} kHz`;
}

export function formatChannels(channels: number): string {
  return channels === 1 ? "Mono" : channels === 2 ? "Stereo" : channels > 0 ? `${channels} channels` : "—";
}

/** A size in bytes, like 4.7 KB */
export function formatSize(size: number): string {
  if (size < 1024) return `${size} B`;
  const units = ["KB", "MB", "GB"];
  let value = size / 1024, unit = 0;
  while (value >= 1024 && unit < units.length - 1) { value /= 1024; unit++; }
  return `${value.toFixed(value < 10 ? 1 : 0)} ${units[unit]}`;
}

/** Text and tooltip for the Used by cell: how many instruments (bank programs) and wave sounds
    play the wave, or Unused */
export function usedBy(wave: Pick<WaveRow, "instruments" | "sounds">): { text: string; title: string; unused: boolean } {
  const { instruments, sounds } = wave;
  if (!instruments && !sounds) return { text: "Unused", title: "No instrument or sound plays this wave", unused: true };
  const parts = [instruments && plural(instruments, "instrument"), sounds && plural(sounds, "sound")].filter(Boolean) as string[];
  const text = instruments && sounds ? `${instruments.toLocaleString("en-US")} instr. · ${plural(sounds, "sound")}` : parts[0] ?? "";
  return { text, title: `Played by ${parts.join(" and ")}`, unused: false };
}

/** Tooltip for a wave archive: its index and name, or what plays from it */
export function archiveTitle(archive: WaveArchiveSummary): string {
  const place = `Wave archive ${archive.index}`;
  if (archive.name) return `${place}: ${archive.name}`;
  if (!archive.ownerCount) return place;
  const more = archive.ownerCount > archive.owners.length ? ` and ${archive.ownerCount - archive.owners.length} more` : "";
  const what = archive.owner === "bank" ? "the bank" : "the wave sound data of";
  return `${place}, of ${what} ${archive.owners.join(", ")}${more}`;
}

const NOTES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];

/** Key name with C4 at 60, like the sequence editor's keyboard */
export const keyName = (key: number) => `${NOTES[((key % 12) + 12) % 12]!}${Math.floor(key / 12) - 1}`;

/** A region's keys and velocities, like "C3–B4" or "All keys, velocities 0–63" */
export function regionLabel(region: WaveRegionUse): string {
  const [low, high] = region.keys;
  const keys = low <= 0 && high >= 127 ? "All keys" : low === high ? keyName(low) : `${keyName(low)}–${keyName(high)}`;
  const [soft, loud] = region.velocities;
  return soft <= 0 && loud >= 127 ? keys : `${keys}, velocities ${soft}–${loud}`;
}

/** Collapses ids into the fewest id: values, like 3 and 10-14 */
export function idRuns(ids: readonly number[]): string[] {
  const sorted = [...new Set(ids)].filter(id => Number.isInteger(id) && id >= 0).sort((a, b) => a - b);
  const runs: string[] = [];
  for (let at = 0; at < sorted.length;) {
    let end = at;
    while (end + 1 < sorted.length && sorted[end + 1] === sorted[end]! + 1) end++;
    runs.push(sorted[at] === sorted[end] ? `${sorted[at]}` : `${sorted[at]}-${sorted[end]}`);
    at = end + 1;
  }
  return runs;
}

// Most values one search key takes. Matches VALUE_LIMIT in archives/sound_search.py.
const CHIP_LIMIT = 64;

/** Sound-list search chips for these sound ids */
export function soundsQuery(ids: readonly number[]): string {
  return idRuns(ids).slice(0, CHIP_LIMIT).map(value => writeChip({ key: "id", value })).join(" ");
}

/** Sound-list search for the sequences that play these banks, by name. Unnamed banks can't be
    searched for. */
export function banksQuery(names: readonly (string | null)[]): string {
  const named = [...new Set(names.filter((name): name is string => Boolean(name)))];
  return named.slice(0, CHIP_LIMIT).map(value => writeChip({ key: "bank", value })).join(" ");
}

/** SVG path with one vertical bar per peak, in a box height tall. Each bar is at least 1 unit
    tall to keep silence visible. */
export function peakPath(peaks: WavePeaks, height: number): string {
  const middle = height / 2;
  const count = Math.min(peaks.min.length, peaks.max.length);
  const parts: string[] = [];
  const at = (value: number) => middle - Math.max(-1, Math.min(1, value)) * middle;
  for (let index = 0; index < count; index++) {
    const high = peaks.max[index]!, low = peaks.min[index]!;
    let top = at(Math.max(high, low));
    let bottom = at(Math.min(high, low));
    if (bottom - top < 1) {
      const center = (top + bottom) / 2;
      top = center - 0.5;
      bottom = center + 0.5;
    }
    parts.push(`M${index + 0.5} ${round(top)}V${round(bottom)}`);
  }
  return parts.join("");
}

const round = (value: number) => Math.round(value * 100) / 100;

/** x of a sample in a drawing width wide */
export function xOf(sample: number, samples: number, width: number): number {
  return samples > 0 ? Math.max(0, Math.min(width, sample / samples * width)) : 0;
}

/** Playhead position after elapsed seconds of play. It goes through once, then wraps within the
    loop (in seconds, end exclusive). */
export function playheadAt(elapsed: number, duration: number, loop: { start: number; end: number } | null): number {
  const played = Math.max(0, Number.isFinite(elapsed) ? elapsed : 0);
  if (!loop || loop.end <= loop.start) return Math.min(played, duration);
  if (played < loop.end) return played;
  return loop.start + (played - loop.end) % (loop.end - loop.start);
}
