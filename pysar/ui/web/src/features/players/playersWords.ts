// Wording for the Players view: the player list, the picked player's limits
// and channels, and what its sounds need of them. JAudio archives show the
// categories of their sound table in the players' place.

import type { PlayerRow } from "../../../shared/players";
import { andList, count, plural } from "../../core/wording/words";
import { CHANNELS, channelRanges, maskChannels } from "../../ui/itemViews/listDetailModel";
import type { PlayerSortKey, PlayerWarning } from "./playersModel";

// The list

export const MAX_HINT = "How many of its sounds play at once";
export const SOUNDS_HINT = "The sounds that play on it";
export const CATEGORY_SOUNDS_HINT = "The sounds in it";

const SORT_NAMES: Record<PlayerSortKey, string> = {
  index: "ID",
  name: "name",
  count: "max sounds",
  sounds: "sounds",
};

/**
 * A sort button's name. While the list is sorted by the column it says which
 * way, like "Sorted by sounds, descending". Otherwise it says what a click
 * does, like "Sort by sounds".
 */
export function sortLabel(key: PlayerSortKey, direction: "asc" | "desc" | null): string {
  if (!direction) {
    return `Sort by ${SORT_NAMES[key]}`;
  }

  return `Sorted by ${SORT_NAMES[key]}, ${direction === "asc" ? "ascending" : "descending"}`;
}

/** The tooltip of a player row's warning icon. */
export const WARNING_TITLES: Record<PlayerWarning, string> = {
  zeroLimit: "Its limit of 0 keeps its sounds from playing.",
  unplayable: "Some of its sounds lack the channels they need.",
  warning: "The archive's checks found a problem with it.",
};

/**
 * Format a player row's tooltip: its stored limits on the first line and its
 * sound count on the second, like "Max 4 sounds and a 20 KB heap\n12 sounds".
 * A category stores no limits and shows only the count.
 *
 * Pass heap as the formatted heap size, or null when the player stores none.
 */
export function playerRowTitle(row: PlayerRow, heap: string | null): string {
  const limits = [
    row.playableSoundCount === null ? null : `max ${plural(row.playableSoundCount, "sound")}`,
    heap === null ? null : row.heapSize ? `a ${heap} heap` : "no heap",
    channelLimit(row),
  ].filter(part => part !== null);
  const sounds = plural(row.soundCount, "sound");
  if (!limits.length) {
    return sounds;
  }

  const line = andList(limits);

  return `${line[0]!.toUpperCase()}${line.slice(1)}\n${sounds}`;
}

// Describe a DS player's allocated channels in lowercase. Use en dashes
// between range endpoints and return null on other consoles.
function channelLimit(row: PlayerRow): string | null {
  if (row.streamChannels) {
    return row.streamChannels.length ? `streams on ${channelRanges(row.streamChannels)}` : "no stream channel";
  }

  if (row.channelFlags === null) {
    return null;
  }

  if (row.channelFlags === 0) {
    return "any channel";
  }

  const channels = maskChannels(row.channelFlags);

  return channels.length === CHANNELS ? "all 16 channels" : `channels ${channelRanges(channels)}`;
}

// The stage

export const PLAYS_ONE_KIND = "On the DS a player plays sequences or streams but not both.";
export const CATEGORY_NOTE = "Categories group sounds in the archive's sound table and store no playback limits.";
export const BLOCKS_PLAYBACK = "Blocks all playback";
export const HEAP_NEED_HINT =
  "The most heap any of its sounds takes for files no group loads. The game may load them itself.";

/** A need before the sound that has it, like "Needs 20 KB for". */
export const needsFor = (amount: string): string => `Needs ${amount} for`;

// The DS channels

export const STREAM_CHANNELS_HINT =
  "The DS's hardware channels it plays a stream on, in the order of the stream's channels";
export const ALL_CHANNELS_TITLE = "Let its sequences take all 16 channels.";
export const ANY_CHANNEL_TITLE = "Let its sequences take any free channel. The archive stores 0.";
export const ANY_CHANNEL = "Any channel: the archive stores 0";
export const STREAMS_PLAY_HERE = "Streams play here too";
export const streamsOn = (channels: string): string => `Streams on ${channels || "no channel"}`;
export const channelLabel = (channel: number): string => `Channel ${channel}`;
export const channelHint = (channel: number, hardware: string): string => `Channel ${channel}: ${hardware}`;
export const STREAMED_HINT = "A player of streams plays on it, which locks it while a stream plays.";
export const LAST_CHANNEL_HINT = "A player takes one channel at least. None would let its sequences take any.";
export const SEQUENCE_CHANNELS_HINT = "The most channels a sequence of it takes, one for each of its tracks";
export const STREAM_CHANNELS_NEED_HINT = "The most channels a stream of it has";

/** The channels that the most demanding sound of a DS player needs. */
export const peakChannels = (channels: number, streams: boolean): string =>
  `${streams ? "Widest stream" : "Peak sequence"} needs ${plural(channels, "channel")}`;

// What the sounds need

export const NEEDS_UNKNOWN = "The archive changed while Pysar worked out what its sounds need. Pick the player again.";
export const UNPLAYABLE_HINT =
  "Sounds that take more channels than it allows or play instruments on PSG or noise channels it doesn't allow";
export const UNLOADED_HINT = "Sounds with files no group loads that are larger than its heap";
export const UNLOADED_NOTE = "The game may load these itself. If it doesn't, each needs the heap size shown.";
export const lacksChannels = (hardware: string): string =>
  `It plays instruments on the ${hardware} channels. The player allows none of them.`;

/** A channel kind that a player leaves out, like "No noise". */
export const noChannels = (kind: string): string => `No ${kind}`;

// Details

export const PLAYS = { sequences: "Sequence sounds", streams: "Stream sounds" } as const;
export const DISABLED_LIMIT = "0 (disabled)";
export const exactBytes = (value: number): string => `(${plural(value, "byte")})`;
export const ALL_FIT = "All sounds fit";

/** What the checks found, like "3 unplayable, 2 ungrouped". */
export function checksSummary(unplayable: number, unloaded: number): string {
  const found = [
    unplayable ? `${count(unplayable)} unplayable` : null,
    unloaded ? `${count(unloaded)} ungrouped` : null,
  ];

  return found.filter(Boolean).join(", ");
}

export const FACT_HINTS = {
  maxSounds: "How many of its sounds play at once",
  heap: "The memory each of its sounds gets for files no group loads",
  channels: "The DS's hardware channels its sounds may take",
  checks: "Whether its sounds have the channels and the memory they need",
} as const;
export const NO_PLAYER_SOUNDS = "No sound uses this player.";
export const NO_CATEGORY_SOUNDS = "No sound is in this category.";
export const unnamedSearch = (one: string): string => `Only a ${one} with a name can be searched for.`;

// Deleting a player that sounds play on

/** Why a player's delete asks first, like "128 sounds play on it." */
export const soundsNeedPlayer = (sounds: number): string =>
  `${plural(sounds, "sound")} play on it. Pick the player that takes them.`;

/** What the sheet says when no other player can take the sounds. */
export const noPlayerTakes = (sounds: number): string =>
  `${plural(sounds, "sound")} play on it and no other player can take them. Add a player first.`;
