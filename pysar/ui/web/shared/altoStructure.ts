// The structure around an Alto collection's recordings (pysar/ui/views/alto_structure.py):
// sound events and BGM events for the Events view, resource packs for the Groups view, and mix
// groups and buses for the Players view. Linking events to recordings runs once per tab. Until
// it's done, answers carry pending and the page asks again.

/** Nothing to list: outside a game dump, an error, or still linking */
export interface AltoUnavailable { available: boolean; pending?: boolean; error?: string | null; rows?: never }

/** One row of the Events list. id is "s" + a sound event's index or "m" + a BGM event's. */
export interface SoundEventRow { id: string; kind: "sound" | "music"; name: string; user: string; recordings: number; group: string | null }
export interface SoundEventList { available: true; pending?: never; total: number; matched: number; rows: SoundEventRow[] }

export interface SoundEventTrigger { kind: "action" | "property" | "always"; source: string | null; slot: string | null; global: boolean }

/** One call of an event tree. kind is "recording", "silence" or a container like "random". */
export interface SoundEventStep {
  call: number;
  key: string;
  kind: string;
  /** As stored. [Placeholders] are filled in by the game. */
  recording: string | null;
  /** The recording in this collection, or null */
  soundId: number | null;
  settings: [string, string][];
  weight: number | null;
  condition: string | null;
  property: string | null;
  /** A jump's target event key */
  target: string | null;
  children: SoundEventStep[];
}

export interface SoundEventDetails {
  index: number;
  key: string;
  user: string;
  /** false when the user's name is unknown and user is its hash */
  userNamed: boolean;
  group: string | null;
  distance: string | null;
  triggers: SoundEventTrigger[];
  tree: SoundEventStep;
  recordings: { name: string; soundId: number | null }[];
  /** Stored names that match no recording */
  missing: string[];
  error?: never;
  pending?: never;
}

export interface SoundEventLayer { recording: string; soundId: number; volume: number; pitch: number; delay: number }
export type SoundEventPreview =
  | { token: string; duration: number | null; path: number[]; layers: SoundEventLayer[]; missing: string[]; error?: never }
  | { error: string; token?: never };

export interface RecordingUses {
  available: boolean;
  pending?: boolean;
  error?: string | null;
  eventCount?: number;
  musicCount?: number;
  events?: { index: number; key: string; user: string }[];
  music?: string[];
}

/** The Groups view of an Alto collection: what loads together for each SLink user */
export interface AltoPackRow { index: number; name: string; label: string; resourceCount: number; recordingCount: number }
export interface AltoPackList { groups: AltoPackRow[] }
export interface AltoPackDetails {
  index: number;
  name: string;
  label: string;
  files: { name: string; recordingCount: number }[];
  sounds: { count: number; first: { soundId: number; name: string; type: string }[] };
  /** The SLink user of the same name, for finding its events */
  user: string | null;
}

/** The Players view of an Alto collection: mix groups (folders and groups) and buses */
export type AltoMixKind = "folder" | "group" | "bus";
export interface AltoMixRow { index: number; name: string; label: string; path: string; kind: AltoMixKind; events: number | null }
export interface AltoMixList { pending: boolean; players: AltoMixRow[] }
export interface AltoSend { name: string; volume: number }
export type AltoMixDetails =
  | {
    index: number; kind: "folder" | "group"; name: string; label: string; path: string; parent: string | null; children: string[];
    sends: AltoSend[]; ducking: { preset: string; volume: number | null; duckIn: number | null; duckOut: number | null }[];
    pauses: string[]; pending: boolean; eventCount: number; events: { index: number; key: string; user: string }[];
  }
  | {
    index: number; kind: "bus"; name: string; label: string; channels: number | null; volume: number | null; effects: string[];
    sends: AltoSend[]; sources: { name: string; kind: "bus" | "group"; volume: number }[];
  };
