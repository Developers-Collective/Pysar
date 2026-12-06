import type { BankDetails, BankProgram, BankRegion, BankWave } from "../../../shared/banks";
import { andList, count, plural } from "../../core/wording/words";
import {
  keyRegions,
  keySpan,
  noteName,
  programKeys,
  programKind,
  shared,
  splitsVelocities,
  velocitySpan,
  type WaveDrop,
} from "./banksModel";
import { ofThePsg, regionsLabel, wavesLabel } from "./banksWords";

/**
 * The name of the wave that a region plays, like "Galaxy #3". A wave of the
 * bank's own wave archive goes by its index alone, like "Wave #3". A DS
 * region that plays the sound hardware names it, like "PSG noise".
 *
 * Pass number for a region whose wave isn't known. The label is then
 * "Wave 7".
 */
export function waveLabel(wave: BankWave | undefined, number?: number): string {
  if (!wave) {
    return `Wave ${number ?? "?"}`;
  }

  if (wave.kind === "noise") {
    return "PSG noise";
  }

  if (wave.kind === "psg") {
    return wave.duty === 7 ? "PSG square, silent" : `PSG square ${((wave.duty ?? 3) + 1) * 12.5}%`;
  }

  if (wave.index === null || !wave.waveArchive) {
    return `Wave ${wave.number}`;
  }

  return wave.waveArchive.own ? `Wave #${wave.index}` : `${wave.waveArchive.name} #${wave.index}`;
}

/**
 * The facts of a region's wave for a tooltip, one per line. The first line
 * reads like "0.18 s at 32,000 Hz in stereo". The lines after it say whether
 * the wave loops and where it is stored. A wave that can't be read gives the
 * host's reason instead.
 */
export function waveDetail(wave: BankWave | undefined): string {
  if (!wave) {
    return "";
  }

  if (wave.kind === "psg") {
    return "A square wave of the DS's sound hardware, which plays no wave of a wave archive";
  }

  if (wave.kind === "noise") {
    return "The noise of the DS's sound hardware, which plays no wave of a wave archive";
  }

  if (wave.error) {
    return wave.error;
  }

  const lines = [audioLine(wave), wave.loops ? "Loops" : null, placeLine(wave)];

  return lines.filter(Boolean).join("\n");
}

// A wave's length, rate and channels, like "0.18 s at 32,000 Hz in stereo".
function audioLine(wave: BankWave): string | null {
  const rate = wave.sampleRate ? `${count(wave.sampleRate)} Hz` : null;
  const length = rate && wave.sampleCount !== null ? formatSeconds(wave.sampleCount / wave.sampleRate!) : null;
  const sound = length ? `${length} at ${rate}` : rate;
  if (!wave.channels || wave.channels < 2) {
    return sound;
  }

  const channels = wave.channels === 2 ? "stereo" : `${wave.channels} channels`;

  return sound ? `${sound} in ${channels}` : `In ${channels}`;
}

// Where a wave is stored, like "In Galaxy".
function placeLine(wave: BankWave): string | null {
  const archive = wave.waveArchive;
  if (!archive) {
    return null;
  }

  if (!archive.own) {
    return `In ${archive.name}`;
  }

  return `In the bank's own ${archive.index === null ? "raw wave data" : `wave archive ${archive.index}`}`;
}

/**
 * What the regions play. Regions that all play one wave name it, like
 * "Galaxy #3". Regions that play different waves count them, like "4 waves".
 */
export function regionWaves(regions: readonly BankRegion[], waves: ReadonlyMap<number, BankWave>): string {
  const wave = shared(regions.map(region => region.wave));
  if (wave !== undefined) {
    return waveLabel(waves.get(wave), wave);
  }

  return wavesLabel(new Set(regions.map(region => region.wave)).size);
}

/** Format a duration, like "0.18 s" or "3 ms" for very short sounds. */
export function formatSeconds(seconds: number): string {
  if (seconds < 0.01) {
    return `${Math.round(seconds * 1000)} ms`;
  }

  return `${seconds.toLocaleString("en-US", { maximumFractionDigits: seconds < 10 ? 2 : 0 })} s`;
}

/**
 * Format a region's pitch ratio as signed cents with a trailing cent sign.
 * Return null when the tune is unset or shifts pitch by less than 0.05 cents.
 */
export function formatTune(tune: number): string | null {
  if (!(tune > 0)) {
    return null;
  }

  const cents = 1200 * Math.log2(tune);
  if (Math.abs(cents) < 0.05) {
    return null;
  }

  const rounded = Math.abs(cents) >= 10 ? Math.round(cents) : Math.round(cents * 10) / 10;
  return `${rounded > 0 ? "+" : "−"}${count(Math.abs(rounded))} ¢`;
}

/**
 * A pan of 0 to 127 as its distance from the middle at 64, like "L20" or "R8".
 * Null for the middle.
 */
export function formatPan(pan: number): string | null {
  if (pan === 64) {
    return null;
  }

  return pan < 64 ? `L${64 - pan}` : `R${pan - 64}`;
}

/**
 * Summarize a bank's contents as separate facts, like ["12 programs", "43
 * waves (3 of the PSG)"].
 */
export function bankSummary(details: BankDetails): string[] {
  const psg = details.waves.filter(wave => wave.kind !== "wave").length;
  const waves = plural(details.waves.length, "wave");

  return [plural(details.programs.length, "program"), psg ? `${waves} ${ofThePsg(psg)}` : waves];
}

/**
 * The other banks that use this bank's file, like "Shares its file with banks
 * 34 and 35". More than three are only counted. Null when no other bank uses
 * the file.
 */
export function sharedFileText(details: Pick<BankDetails, "sharesFileWith">): string | null {
  const others = details.sharesFileWith ?? [];
  if (!others.length) {
    return null;
  }

  if (others.length > 3) {
    return `Shares its file with ${others.length} other banks`;
  }

  return `Shares its file with bank${others.length === 1 ? "" : "s"} ${andList(others.map(String))}`;
}

/**
 * What a drop of audio files on a program does, like "Play on C2" or "Add keys
 * from C4".
 */
export function waveDropText(program: BankProgram, drop: WaveDrop): string {
  if (drop.kind === "kit") {
    return `Add keys from ${noteName(drop.key)}`;
  }

  if (drop.regions.length > 1) {
    return `Play on ${drop.regions.length} regions`;
  }

  const region = program.regions[drop.regions[0]!];
  const vel = region ? velocitySpan(region.velocities) : null;
  return region ? `Play on ${keySpan(region.keys)}${vel ? ` at velocity ${vel}` : ""}` : "Play here";
}

/**
 * What a program plays, in one line for its row in the program list. A
 * program whose regions all play one wave names the wave, like "SE_JUMP #0".
 * Other programs name their kind, like "Drum set" or "Velocity split".
 */
export function programRowText(program: BankProgram, waves: ReadonlyMap<number, BankWave>): string {
  const first = program.regions[0];
  if (!first) {
    return "No regions";
  }

  if (program.regions.every(region => region.wave === first.wave)) {
    return waveLabel(waves.get(first.wave), first.wave);
  }

  if (program.kind === "drum set") {
    return "Drum set";
  }

  return splitsVelocities(program) && keyRegions(program).length === 1 ? "Velocity split" : programKind(program).label;
}

/**
 * The tooltip of a program's row, one fact per line. Its kind comes first,
 * like "Key split by velocity". Its keys and region count follow. Pass unused
 * for a program that none of the bank's sequences play. The tooltip then ends
 * with "Not played".
 */
export function programRowTitle(program: BankProgram, unused: boolean): string {
  const kind = programKind(program);
  const keys = programKeys(program);
  const regions = regionsLabel(program.regions.length);
  const lines = [
    kind.velocities ? `${kind.label} by velocity` : kind.label,
    keys ? `${keySpan(keys)} (${regions})` : regions,
    unused ? "Not played" : null,
  ];

  return lines.filter(Boolean).join("\n");
}
