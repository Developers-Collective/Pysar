// The New sound sheet's host calls (pysar/ui/sounds/creating.py) and the
// wording that doesn't need React.

import { isAudioExtension } from "../../core/audioFiles";
import { host, on } from "../../core/hostBridge";
import { plural } from "../../core/wording/words";
import type { ChoiceOption } from "../../ui/sheet/Choice";
import type { LoopChoice, LoopEdit } from "../replacing/replaceTypes";
import { channelsInTracks, LOOP_POINTS_FOUND, NO_LOOP_POINTS, newSoundPosition } from "./createWords";
import { extensionOf, type SoundExtensions } from "./droppedSounds";

export { fitsKind } from "./droppedSounds";

export type NewSoundKind = "stream" | "wave" | "sequence";

/** The kinds in the order of the sheet's Type choice: SEQ, WAVE, then STRM. */
export const KINDS: readonly NewSoundKind[] = ["sequence", "wave", "stream"];

/** The sound list type used by each kind's colours and pills. */
export const SOUND_TYPES: Record<NewSoundKind, "STRM" | "WAVE" | "SEQ"> = {
  stream: "STRM",
  wave: "WAVE",
  sequence: "SEQ",
};

interface SoundKindText {
  title: string;
  pill: string;
}

export const KIND_TEXT: Record<NewSoundKind, SoundKindText> = {
  stream: { title: "Stream", pill: "STREAM" },
  wave: { title: "Wave sound", pill: "WAVE" },
  sequence: { title: "Sequence", pill: "SEQ" },
};

// A wave sound plays one wave in mono or stereo. Keep in sync with
// WAVE_SOUND_CHANNELS in the host's new_sound_checks.py.
const WAVE_SOUND_CHANNELS = 2;

/**
 * Where a new sound lands: its ID and the sound before it. after is "the
 * game's last sound" or an added sound, like "#6781 STRM_X". after is null in
 * an archive without sounds.
 */
export interface NextId {
  nextId: number;
  after: string | null;
}

/** The kinds of sound that the archive takes, and the ID a new sound gets. */
export interface NewSoundKinds extends NextId {
  /** reason explains why a kind is unavailable. null means it is accepted. */
  kinds: { kind: NewSoundKind; reason: string | null }[];

  /**
   * The extensions of the files that the archive takes as sounds. Other
   * dropped files open as archives.
   */
  extensions: SoundExtensions;
}

interface StoredSoundPath {
  folder: string;
  extension: string;
  canChange: boolean;
}

/**
 * What the New sound sheet offers for one kind: the sounds to set the new
 * sound up like, the encodings and where a new stream file goes.
 */
export interface NewSoundForm extends NextId {
  /** Existing sounds of this kind that can supply the initial settings. */
  likes: { soundId: number; name: string }[];

  /**
   * The sound of likes that the sheet starts with. The opener of the sheet
   * chose it, or the host suggests it. null when likes is empty.
   */
  like: number | null;

  /**
   * The players a sound can get that's set up like no other, and for a
   * sequence the banks. Empty where the archive has none.
   */
  players: { id: number; name: string }[];
  banks: { id: number; name: string }[];

  /**
   * Why the host suggests like, for example "Selected in the list.". null
   * when the opener of the sheet chose like.
   */
  likeWhy: string | null;

  /**
   * What the new sound takes from like, for example "Player and volume come
   * from this sound."
   */
  copies: string;

  /**
   * Where a new stream file goes. null for other kinds and for streams stored
   * in the archive (DS).
   */
  stored: StoredSoundPath | null;

  /** The prefix of a name made from a file name, like STRM_. "" for none. */
  prefix: string;
  encodings: { value: string; label: string }[];
  encoding: string | null;
  encodingWhy: string | null;
  error?: string;
}

/**
 * A file that the host read for a new sound. error says why the file can't be
 * added, and null means it can. details holds the technical text for the
 * Details disclosure.
 */
export interface NewSoundFile {
  path: string;
  fileName: string;
  error: string | null;
  details?: string;
  suggestedName?: string;

  /**
   * Whether Pysar encodes the file's audio. A new sequence is never encoded.
   * Neither is a stream file that the archive's games can play as it is.
   */
  encoded?: boolean;
  channels?: number | null;
  sampleRate?: number | null;
  duration?: number | null;

  /** Whether the audio file or stream file has loop points. */
  loop?: boolean | null;

  /**
   * The loop that the form's loop fields start with, for audio that Pysar
   * encodes. A stream file that goes in as it is has none.
   */
  loopEdit?: LoopEdit | null;

  /** Number of MIDI tracks that contain notes. */
  tracks?: number | null;
}

/**
 * What the host found wrong with a new sound's name and with the path of its
 * stream file. storedNote is a warning about that path. Each field is null
 * when there's nothing to say.
 */
export interface NewSoundCheck {
  name: string | null;
  stored: string | null;
  storedNote: string | null;
}

/**
 * One sound for the host to add: the file to read, the kind and name of the
 * sound and the settings chosen in the sheet.
 */
export interface NewSoundRequest {
  kind: NewSoundKind;
  path: string;
  name: string;
  like: number | null;
  encoding: string | null;
  stored: string | null;

  /** The loop set in the form. Leave it out to keep the file's own loop. */
  loop?: LoopChoice;

  /**
   * The player and the bank of a sound that's set up like no other, by
   * their IDs. The host ignores it while like names a sound.
   */
  setup?: { player: number | null; bank: number | null };
}

/** The sound the host added, or why the host refused to add it. */
export type NewSoundResult =
  | {
      soundId: number;
      name: string;
      soundType: string;
      changed: boolean;
      dirty: boolean;
      editRevision: number;
      error?: undefined;
    }
  | { error: string; details?: string };

/** The created sound to reveal after the sheet closes. */
export interface AddedSound {
  soundId: number;
  name: string;
  soundType: string;
}

/**
 * The sounds that a batch added, or why adding the batch failed. path names
 * the file that made it fail. Nothing of the batch is added then.
 */
export type NewSoundsResult =
  | {
      sounds: AddedSound[];
      changed: boolean;
      dirty: boolean;
      editRevision: number;
      error?: undefined;
    }
  | {
      error: string;
      details?: string;
      path?: string;
    };

/**
 * The desktop.newSoundProgress event that the host sends while it adds a
 * batch. token is the one that the page passed to addMany.
 */
export interface NewSoundProgress {
  token: string;
  done: number;
  total: number;
}

export const creatingHost = {
  kinds: (id: string) => host<NewSoundKinds>("getNewSoundKinds", id),
  form: (id: string, kind: NewSoundKind, like: number | null, selected: number | null) =>
    host<NewSoundForm>("getNewSoundForm", id, kind, like, selected),
  /**
   * Read a file for a new sound. Without path the host asks for a file first.
   * The result is null when the user cancels the file picker.
   */
  readFile: (id: string, kind: NewSoundKind, path?: string) =>
    host<NewSoundFile | null>("readNewSoundFile", id, kind, ...(path ? [path] : [])),
  check: (id: string, kind: NewSoundKind, name: string, stored: string | null) =>
    host<NewSoundCheck>("checkNewSound", id, kind, name, stored),
  choosePath: (id: string, stored: string) =>
    host<{ path?: string; error?: string } | null>("chooseNewStreamPath", id, stored),
  add: (id: string, request: NewSoundRequest) => host<NewSoundResult>("addNewSound", id, request),
  undo: (id: string, revision: number) => host<{ undone?: boolean; error?: string }>("undoNewSound", id, revision),
  /** Return an error per sound in batch order. null means no error. */
  checkMany: (
    id: string,
    sounds: {
      kind: NewSoundKind;
      name: string;
      stored: string | null;
    }[],
  ) => host<(string | null)[]>("checkNewSounds", id, sounds),
  addMany: (id: string, requests: NewSoundRequest[], token: string) =>
    host<NewSoundsResult>("addNewSounds", id, requests, token),
  /**
   * Open the files of a drop that aren't sounds. They open the way gui_lib
   * opens a drop that no drop target accepts.
   */
  openDropped: (paths: string[]) => host<void>("openDroppedFiles", paths),
  onNewSoundRequested: (listener: (request: { id: string | null }) => void) =>
    on<{ id: string | null }>("desktop.newSoundRequested", listener),
  onProgress: (listener: (event: NewSoundProgress) => void) =>
    on<NewSoundProgress>("desktop.newSoundProgress", listener),
};

/** The reason an archive gives for refusing a kind. null when it takes it. */
const reasonOf = (kinds: NewSoundKinds, kind: NewSoundKind): string | null =>
  kinds.kinds.find(each => each.kind === kind)?.reason ?? null;

/** The Type choice's options. A kind the archive refuses carries its reason. */
export function typeOptions(kinds: NewSoundKinds): ChoiceOption<NewSoundKind>[] {
  return KINDS.map(kind => ({ value: kind, label: KIND_TEXT[kind].title, reason: reasonOf(kinds, kind) }));
}

/**
 * The kind that the New sound sheet starts with, or null when the archive
 * takes no kind.
 *
 * given is the kind that the opener asked for or that its file makes. It
 * wins when the archive takes it. Otherwise the type of the sound selected
 * in the list, like "STRM", picks the kind. Otherwise the sheet starts with
 * the first kind that the archive takes.
 */
export function startingKind(
  kinds: NewSoundKinds,
  given: NewSoundKind | null,
  selected: string | null,
): NewSoundKind | null {
  const ofSelected = KINDS.find(kind => SOUND_TYPES[kind] === selected);
  const wanted = [given, ofSelected, ...KINDS];
  return wanted.find((kind): kind is NewSoundKind => kind != null && reasonOf(kinds, kind) === null) ?? null;
}

/**
 * Why the archive takes no new sound at all, from its kinds' reasons. Kinds
 * with the same reason say it once. null when the archive takes a kind.
 */
export function refusal(kinds: NewSoundKinds): string | null {
  const reasons = KINDS.map(kind => reasonOf(kinds, kind));
  if (reasons.includes(null)) {
    return null;
  }

  return [...new Set(reasons)].join(" ");
}

/**
 * The kind of sound that a file makes, for an opener of the sheet that gives
 * a file but no kind. A .mid or .midi file makes a sequence. An audio file
 * like .wav makes a stream. Any other file gives null.
 *
 * Dropped files don't need this. They come with the kind that the archive
 * gives their extension (SoundExtensions).
 */
export function kindOfPath(path: string | undefined): NewSoundKind | null {
  const extension = path ? extensionOf(path) : "";
  if (extension === ".mid" || extension === ".midi") {
    return "sequence";
  }

  if (isAudioExtension(extension)) {
    return "stream";
  }

  return null;
}

/**
 * The name that a new sound gets from its file's suggested name, like
 * "STRM_TITLE" from "TITLE" with the prefix "STRM_". The prefix isn't added
 * twice. A name that would start with a digit gets a "_" in front.
 */
export function nameFromFile(suggested: string, prefix: string): string {
  if (!suggested) {
    return "";
  }

  const named = prefix && !suggested.startsWith(prefix) ? `${prefix}${suggested}` : suggested;
  return /^[0-9]/.test(named) ? `_${named}` : named;
}

/**
 * The path of a new stream file. That's the path the user chose, else the
 * form's folder with the name and extension. An empty name shows as NAME.
 * null when the form stores no stream file.
 */
export function storedPath(form: NewSoundForm, name: string, chosen: string | null): string | null {
  if (!form.stored) {
    return null;
  }

  return chosen ?? `${form.stored.folder ? `${form.stored.folder}/` : ""}${name || "NAME"}${form.stored.extension}`;
}

/** "Becomes #6781, after the game's last sound." */
export function consequence({ nextId, after }: NextId): string {
  return after ? newSoundPosition(nextId, after) : `Becomes #${nextId}.`;
}

/**
 * The kind that a file makes in place of the form's kind, or null when the
 * form's kind takes the file.
 *
 * Audio with more than two channels makes a stream, where each pair of
 * channels is a track. A wave sound plays one or two channels. The result is
 * null too when the archive takes no stream. The host then says why the file
 * can't be a wave sound.
 */
export function kindForFile(
  kind: NewSoundKind,
  file: Pick<NewSoundFile, "channels">,
  kinds: NewSoundKinds,
): NewSoundKind | null {
  const tooMany = (file.channels ?? 0) > WAVE_SOUND_CHANNELS;

  return kind === "wave" && tooMany && reasonOf(kinds, "stream") === null ? "stream" : null;
}

/**
 * The facts that the sheet shows about a file, like ["Stereo", "2:31",
 * "32 kHz", "Loop points found in the file"]. A MIDI file gives only its
 * tracks with notes, like ["3 tracks with notes"].
 *
 * Pass "stream" as kind for audio that becomes a stream. More than two
 * channels then show with their tracks, like "4 channels in 2 tracks".
 */
export function fileFacts(file: NewSoundFile, kind?: NewSoundKind): string[] {
  if (file.tracks != null) {
    return [`${plural(file.tracks, "track")} with notes`];
  }

  const facts: string[] = [];
  if (file.channels != null) {
    facts.push(channelsFact(file.channels, kind === "stream"));
  }
  if (file.duration != null) {
    facts.push(duration(file.duration));
  }
  if (file.sampleRate != null) {
    facts.push(`${(file.sampleRate / 1000).toLocaleString("en-US", { maximumFractionDigits: 2 })} kHz`);
  }
  if (file.loop != null) {
    facts.push(file.loop ? LOOP_POINTS_FOUND : NO_LOOP_POINTS);
  }
  return facts;
}

function channelsFact(channels: number, inTracks: boolean): string {
  if (channels <= 2) {
    return channels === 1 ? "Mono" : "Stereo";
  }

  return inTracks ? channelsInTracks(channels) : `${channels} channels`;
}

function duration(seconds: number): string {
  if (seconds < 10) {
    return `${seconds.toFixed(1)} s`;
  }

  const whole = Math.round(seconds);
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
}
