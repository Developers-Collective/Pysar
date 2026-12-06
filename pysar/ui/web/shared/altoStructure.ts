// Events and mix routing around an Alto recording collection. Event links are
// computed once per tab. Request pending results again after linking finishes.

/**
 * An unavailable or pending event list. Outside a game dump or after an error,
 * no rows are available. Pending means event links are still being resolved.
 */
export interface AltoUnavailable {
  available: boolean;
  pending?: boolean;
  error?: string | null;
  rows?: never;
}

/**
 * An Events list row. The ID combines "s" with a sound event's index or "m"
 * with a BGM event's index, such as "s12".
 */
export interface SoundEventRow {
  id: string;
  kind: "sound" | "music";
  name: string;
  user: string;
  recordings: number;
  group: string | null;
}

/** Matching sound and music events with counts before and after filtering. */
export interface SoundEventList {
  available: true;
  pending?: never;
  total: number;
  matched: number;
  rows: SoundEventRow[];
}

/** The action or property that makes the game start an event. */
export interface SoundEventTrigger {
  kind: "action" | "property" | "always";
  source: string | null;
  slot: string | null;
  global: boolean;
}

/**
 * One call of an event tree. kind is "recording", "silence" or a container
 * like "random".
 */
export interface SoundEventStep {
  call: number;
  key: string;
  kind: string;

  /** As stored. [Placeholders] are filled in by the game. */
  recording: string | null;

  /** Matching recording id in this collection, or null if unresolved. */
  soundId: number | null;
  settings: [string, string][];
  weight: number | null;
  condition: string | null;
  property: string | null;

  /** Target event key for a jump, or null for other steps. */
  target: string | null;
  children: SoundEventStep[];
}

/** An event tree with the recordings it resolves to in this collection. */
export interface SoundEventDetails {
  index: number;
  key: string;
  user: string;

  /** False when user contains a hash because the SLink name is unknown. */
  userNamed: boolean;
  group: string | null;
  distance: string | null;
  triggers: SoundEventTrigger[];
  tree: SoundEventStep;
  recordings: { name: string; soundId: number | null }[];

  /** Stored names that match no recording. */
  missing: string[];
  error?: never;
  pending?: never;
}

/** A recording selected by an event preview. Delay is in seconds. */
export interface SoundEventLayer {
  recording: string;
  soundId: number;
  volume: number;
  pitch: number;
  delay: number;
}

/** A prepared event variation with the chosen tree path and audio layers. */
export type SoundEventPreview =
  | {
      token: string;
      duration: number | null;
      path: number[];
      layers: SoundEventLayer[];
      missing: string[];
      error?: never;
    }
  | { error: string; token?: never };

/** Events that can play a recording. Pending results need another request. */
export interface RecordingUses {
  available: boolean;
  pending?: boolean;
  error?: string | null;
  eventCount?: number;
  musicCount?: number;
  events?: RecordingEvent[];
  music?: string[];
}

/** A resource pack loaded for one SLink user in the Groups list. */
export interface AltoPackRow {
  index: number;
  name: string;
  label: string;
  resourceCount: number;
  recordingCount: number;
}

/** Resource packs that the game loads together for its SLink users. */
export interface AltoPackList {
  groups: AltoPackRow[];
}

/** The files and recordings in one resource pack. */
export interface AltoPackDetails {
  index: number;
  name: string;
  label: string;
  files: { name: string; recordingCount: number }[];
  sounds: { count: number; first: AltoPackSound[] };

  /** Matching SLink user name for event lookup, or null if absent. */
  user: string | null;
}

/** The kinds of Alto mix entries shown in the Players view. */
export type AltoMixKind = "folder" | "group" | "bus";

/** A mix folder, group or bus as listed in the Players view. */
export interface AltoMixRow {
  index: number;
  name: string;
  label: string;
  path: string;
  kind: AltoMixKind;
  events: number | null;
}

/** Mix entries with a flag for event links that are still being resolved. */
export interface AltoMixList {
  pending: boolean;
  players: AltoMixRow[];
}

/** A destination mix bus and the volume sent to it. */
export interface AltoSend {
  name: string;
  volume: number;
}

/** Routing and effects for a mix group or bus. */
export type AltoMixDetails =
  | {
      index: number;
      kind: "folder" | "group";
      name: string;
      label: string;
      path: string;
      parent: string | null;
      children: string[];
      sends: AltoSend[];
      ducking: AltoDucking[];
      pauses: string[];
      pending: boolean;
      eventCount: number;
      events: RecordingEvent[];
    }
  | {
      index: number;
      kind: "bus";
      name: string;
      label: string;
      channels: number | null;
      volume: number | null;
      effects: string[];
      sends: AltoSend[];
      sources: AltoMixSource[];
    };

/** An event that uses a recording, with its SLink user name. */
export interface RecordingEvent {
  index: number;
  key: string;
  user: string;
}

/** A recording in a resource pack, identified within the collection. */
export interface AltoPackSound {
  soundId: number;
  name: string;
  type: string;
}

/** A ducking preset with its volume and fade times as stored by the game. */
export interface AltoDucking {
  preset: string;
  volume: number | null;
  duckIn: number | null;
  duckOut: number | null;
}

/** A bus or group that sends audio to another mix bus. */
export interface AltoMixSource {
  name: string;
  kind: "bus" | "group";
  volume: number;
}
