// The replace sheet's wording, its states and the files each kind of sound
// takes. No React here, so npm test can load it.

import { audioExtensions } from "../../core/audioFiles";
import { count, noun, plural, soundLabel } from "../../core/wording/words";
import { formatPlaybackTime } from "../player/playerTime";
import type { PlayerStatus } from "../player/playerTypes";
import type { ReplaceFacts, ReplaceKind, ReplacePlan, ReplaceShared } from "./replaceTypes";
import { NOW_OWN_FILE, OWN_STREAM, overwriteTrack, ownReplacementFile, SEQUENCE_FILE_TYPES } from "./replaceWords";

// The files that a row takes in a drop, by the kind of the row's sound: audio
// files and the native files of every console. The host decides what fits the
// archive. A file of another console still opens the sheet. The sheet then
// says in one sentence why the file doesn't fit, instead of the drop doing
// nothing.
const NATIVE_EXTENSIONS: Readonly<Record<ReplaceKind, readonly string[]>> = {
  strm: [".brstm", ".bcstm", ".bfstm", ".strm", ".bwav", ".ast", ".afc"],
  wave: [".brwav", ".bcwav", ".bfwav", ".swav"],
  seq: [".mid", ".midi", ".mml", ".brseq", ".bcseq", ".bfseq", ".sseq", ".bms"],
};

/** Return file extensions accepted for replacing a sound of this kind. */
export function replaceExtensions(kind: ReplaceKind): readonly string[] {
  return kind === "seq" ? NATIVE_EXTENSIONS.seq : [...new Set([...audioExtensions(), ...NATIVE_EXTENSIONS[kind]])];
}

/** Return all file extensions accepted by sound replacement drop targets. */
export function allReplaceExtensions(): readonly string[] {
  return [...new Set((["strm", "wave", "seq"] as const).flatMap(replaceExtensions))];
}

/**
 * The files that a row of kind takes, like "audio or stream files". The drop
 * label says it when the row refuses the dragged files.
 */
export function replaceTakes(kind: ReplaceKind): string {
  return kind === "seq" ? SEQUENCE_FILE_TYPES : kind === "wave" ? "audio or wave files" : "audio or stream files";
}

/** Sheet data-accent values keyed by replacement kind. */
export const KIND_ACCENTS: Readonly<Record<ReplaceKind, string>> = { seq: "SEQ", wave: "WAVE", strm: "STRM" };

export function isReplaceKind(kind: string | null | undefined): kind is ReplaceKind {
  return kind === "seq" || kind === "wave" || kind === "strm";
}

/** Name the replaced content: "notes" for sequences and "audio" otherwise. */
export function replacedPart(kind: ReplaceKind | null): string {
  return kind === "seq" ? "notes" : "audio";
}

/**
 * The drop label next to the pointer, like "Replace #117 SE_JUMP with
 * jump.wav". Without the file's name the label names only the sound. Windows
 * doesn't tell the name during a drag.
 */
export function dropText(soundId: number, name: string, fileName: string | null): string {
  return fileName ? `Replace ${soundLabel(soundId, name)} with ${fileName}` : `Replace ${soundLabel(soundId, name)}`;
}

/**
 * The first of the dragged files' names that a row of kind takes. null when
 * no name fits or the names aren't known.
 */
export function fittingName(names: readonly string[] | null, kind: ReplaceKind): string | null {
  const taken = replaceExtensions(kind);
  return names?.find(name => taken.some(extension => name.toLowerCase().endsWith(extension))) ?? null;
}

/** One audio fact shown for the current and replacement files. */
export interface FactRow {
  label: string;
  current: string;
  replacement: string;

  /** Whether the values differ in a way that may affect the game. */
  differs: boolean;
}

const DASH = "–";

function channels(count: number | null): string {
  if (count === null) {
    return DASH;
  }

  return count === 1 ? "Mono" : count === 2 ? "Stereo" : `${count} channels`;
}

function rate(hertz: number | null): string {
  return hertz === null ? DASH : `${count(hertz)} Hz`;
}

function loop(facts: ReplaceFacts | null): string {
  if (!facts || facts.channels === null) {
    return DASH;
  }

  return facts.loop ? `${formatPlaybackTime(facts.loop.start)} to ${formatPlaybackTime(facts.loop.end)}` : "None";
}

function size(bytes: number | null): string {
  if (bytes === null) {
    return DASH;
  }

  return bytes < 1024 ? `${bytes} bytes` : `${(bytes / 1024).toLocaleString("en-US", { maximumFractionDigits: 1 })} KB`;
}

/** Build comparison rows for the Current and Replacement columns. */
export function factRows(plan: ReplacePlan): FactRow[] {
  const { current, replacement } = plan;
  const row = (label: string, show: (facts: ReplaceFacts | null) => string, differs = false): FactRow => ({
    label,
    current: current ? show(current) : DASH,
    replacement: show(replacement),
    differs,
  });
  const file = row("File", facts => facts?.file ?? DASH);
  if (plan.kind === "seq") {
    return [
      file,
      row("Format", facts => facts?.format ?? DASH),
      row("Size", facts => size(facts?.size ?? null)),
      ...(replacement?.tracks ? [row("Tracks", facts => (facts?.tracks ? String(facts.tracks) : DASH))] : []),
    ];
  }
  const known = current?.channels != null && replacement?.channels != null;
  return [
    file,
    row("Channels", facts => channels(facts?.channels ?? null), known && current!.channels !== replacement!.channels),
    row("Sample rate", facts => rate(facts?.sampleRate ?? null)),
    row("Loop", loop),
    row("Length", facts => (facts?.seconds == null ? DASH : formatPlaybackTime(facts.seconds))),
  ];
}

/** Summarize sharing sounds, like "#125 STRM_A and 2 other sounds". */
export function othersText(shared: ReplaceShared): string {
  const first = shared.others[0];
  const named = first ? soundLabel(first.soundId, first.name) : plural(shared.otherCount, "sound");
  const more = shared.otherCount - 1;
  return more > 0 ? `${named} and ${count(more)} other ${noun(more, "sound")}` : named;
}

/** Offer replacement of the shared stream file or a separate file. */
export function sharedChoices(shared: ReplaceShared) {
  const others = othersText(shared);
  const many = shared.otherCount > 1;
  const own = shared.ownPath ? ownReplacementFile(shared.ownPath) : OWN_STREAM;
  const file = shared.fileName ?? "the stream file";
  return {
    only: { sub: `${own} ${others} ${many ? "keep their" : "keeps its"} music.` },
    both: {
      title: many ? `All ${plural(shared.otherCount + 1, "sound")}` : "Both sounds",
      sub: overwriteTrack(file, many ? "All" : "Both"),
    },
  };
}

/**
 * The toast after a replacement, like "Replaced #125 STRM_N_CASTLE_N.". With
 * ownFile it adds that the sound now has its own file.
 */
export function replacedText(plan: ReplacePlan, ownFile: boolean): string {
  const done = `Replaced ${soundLabel(plan.soundId, plan.name)}.`;
  return ownFile ? NOW_OWN_FILE(done) : done;
}

/**
 * The sheet's phases. choosing keeps the last plan on screen while the file
 * picker is up. details is an error's technical text for its Details
 * disclosure.
 */
export type ReplacePhase =
  | { name: "loading" }
  | { name: "choosing" }
  | {
      name: "ready";
      problem: string | null;
      details?: string;
    }
  | { name: "applying" }
  | {
      name: "failed";
      message: string;
      details?: string;
    };

/**
 * A problem that the sheet shows: a failed read, a blocked plan or a failed
 * edit.
 */
export interface SheetProblem {
  title: string | null;
  message: string;
  tone: "error" | "blocked";

  /** Technical error text for the Details disclosure. null means none. */
  details: string | null;

  /** Whether the problem offers Choose another file. */
  otherFile: boolean;
}

/**
 * The problem that the sheet shows, null when there's none. Pass fileName to
 * name the file in the title of a failed read, like "Couldn't read
 * my_track.wav".
 */
export function sheetProblem(
  phase: ReplacePhase,
  plan: ReplacePlan | null,
  fileName: string | null,
): SheetProblem | null {
  if (phase.name === "failed") {
    return {
      title: fileName ? `Couldn't read ${fileName}` : "Couldn't read the file",
      message: phase.message,
      tone: "error",
      details: phase.details ?? null,
      otherFile: true,
    };
  }
  if (plan?.blocked) {
    return { title: null, message: plan.blocked, tone: "blocked", details: null, otherFile: true };
  }

  if (phase.name === "ready" && phase.problem) {
    return {
      title: `Couldn't replace the ${replacedPart(plan?.kind ?? null)}`,
      message: phase.problem,
      tone: "error",
      details: phase.details ?? null,
      otherFile: false,
    };
  }
  return null;
}

export function canReplace(phase: ReplacePhase, plan: ReplacePlan | null): boolean {
  return phase.name === "ready" && plan !== null && !plan.blocked;
}

/** Audio source selected by the A/B switch. */
export type AuditionSide = "current" | "replacement";

/** Window playback state needed by the replacement sheet. */
export interface AuditionPlayer {
  documentId: string | null;
  soundId: number | null;
  eventPreview?: string;
  status: PlayerStatus;
  position: number;
  duration: number | null;
  error: string;
}

/** Replacement audition state with position and duration in seconds. */
export interface AuditionView {
  /** Playing side. null means playback belongs elsewhere or is stopped. */
  side: AuditionSide | null;
  playing: boolean;
  position: number;
  duration: number | null;
  error: string;
}

/**
 * The window player's state as the sheet of soundId sees it. The replacement
 * plays when the player previews token. The current audio plays when the
 * player plays soundId of this archive.
 */
export function auditionView(
  player: AuditionPlayer,
  sessionId: string,
  soundId: number,
  token: string | null,
): AuditionView {
  let side: AuditionSide | null = null;
  if (player.documentId === sessionId) {
    if (token && player.eventPreview === token) {
      side = "replacement";
    } else if (player.soundId === soundId && !player.eventPreview) {
      side = "current";
    }
  }
  if (!side) {
    return { side, playing: false, position: 0, duration: null, error: "" };
  }

  return {
    side,
    playing: player.status === "playing" || player.status === "loading",
    position: player.position,
    duration: player.duration,
    error: player.status === "error" ? player.error : "",
  };
}

/**
 * How long a side plays, from its facts. A side that loops plays up to the
 * loop's end, as the player counts its duration.
 */
export function sideSeconds(plan: ReplacePlan | null, side: AuditionSide): number | null {
  const facts = side === "current" ? plan?.current : plan?.replacement;
  return facts?.loop?.end ?? facts?.seconds ?? null;
}

/**
 * Where a side starts after the switch: at the position the other side had
 * reached. A position at or past the end of the side's seconds starts the
 * side from the top.
 */
export function startAt(position: number, seconds: number | null): number {
  if (!Number.isFinite(position) || position < 0) {
    return 0;
  }

  if (seconds === null) {
    return position;
  }

  return position >= seconds - 0.05 ? 0 : position;
}

/**
 * What the sheet does with a key: "toggle" plays or pauses and "replace"
 * replaces. null leaves the key to the focused control, like Space in a text
 * field.
 */
export function sheetKey(
  key: string,
  target: {
    tagName: string;
    type?: string;
    modified?: boolean;
  },
): "toggle" | "replace" | null {
  if (target.modified) {
    return null;
  }

  const tag = target.tagName.toLowerCase();
  const typing =
    tag === "textarea" || tag === "select" || (tag === "input" && !["radio", "checkbox"].includes(target.type ?? ""));
  if (key === " ") {
    return typing ? null : "toggle";
  }

  if (key === "Enter") {
    return typing || tag === "button" || tag === "summary" || tag === "a" ? null : "replace";
  }

  return null;
}

/** Format the sheet title's prefix, like "Replace audio of". */
export function titleStart(kind: ReplaceKind | null): string {
  return `Replace ${replacedPart(kind)} of`;
}
