import { count } from "../../core/wording/words";

/** Format a filtered count, like "12 of 340". */
export const shownOf = (shown: number, total: number): string => `${count(shown)} of ${count(total)}`;

export const EVENT_HINTS = {
  user: "The SLink user that plays it, usually an actor",
  recordings: "The recordings it can play",
} as const;
export const listFailed = (error: string): string => `Couldn't list the events. ${error}`;
export const OPEN_SOUND_FOLDER = "Open a game's “Sound” folder to list its events.";
export const NO_MATCHES = "No event matches.";
export const SELECT_EVENT = "Select an event.";
export const noMusicEvent = (name: string): string => `The BGM catalog has no event named ${name}.`;
export const eventLabel = (name: string): string => `${name} event`;
export const NO_MATCHING_RECORDINGS = "No recording matches these conditions.";
export const propertyTitle = (id: string, hash: string): string => `${id} with name hash 0x${hash}`;

// An event's pane

export const eventPaneLabel = (key: string): string => `Event ${key}`;
export const EVENT_PANE_HINTS = {
  user: "The SLink user that plays it, usually an actor",
  group: "The mix group it plays through, in the Mix view",
  structure: "Containers and recordings. The last pick is highlighted.",
  recordings: "Every recording it can play",
} as const;
export const missingCount = (missing: number): string => `${count(missing)} missing`;
export const PLAYS_NO_RECORDING = "Plays no recording.";
export const showMore = (more: number): string => `Show ${count(more)} more`;

// Mix

export const MIX_HINTS = {
  events: "The events that play through it",
  sends: "The buses it plays into and their send levels",
  ducking: "Manual ducking presets that lower it",
} as const;
export const sendTitle = (level: string): string => `Send ${level}`;
export const duckTitle = (duckIn: number, duckOut: number): string => `In ${duckIn} s, out ${duckOut} s`;
export const SELECT_MIX = "Select a group or bus.";
export const NO_MIX = "This game lists no mix groups or buses.";
export const NO_DIRECT_EVENTS = "No event plays through it directly.";

// Groups

export const PACK_HINTS = {
  files: "The resource files it loads",
  recordings: "The recordings in those files",
  packFiles: "The resource files the game loads for it",
} as const;
export const packLabel = (label: string): string => `Group ${label}`;
export const SELECT_PACK = "Select a group.";
export const NO_PACKS = "This game lists no resource packs.";
export const NO_PACK_RECORDINGS = "None of its recordings are in this collection.";
export const PREPARE_FAILED = "Couldn't prepare the event. Play it again.";
export const LIVE_NOTE = "Changes apply while it plays. Seeking isn't available.";
export const SNAPSHOT_NOTE = "Changes apply when playback restarts.";
export const NO_ACTIVE_RECORDINGS = "No recording is playing.";
export const START_LIVE = "Select Play live to start.";

export const booleanRequired = (label: string): string => `${label} must be true or false.`;

export const SEED_RANGE = "Seed must be a whole number from 0 to 4294967295.";

/**
 * Describe an event display failure using the host's explanation, like
 * "Couldn't show the event: its resource is missing".
 */
export const eventFailed = (problem: string): string => `Couldn't show the event: ${problem}`;
