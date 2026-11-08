// The Players view's data (src/views/PlayersView.tsx, pysar/ui/views/players_view.py). A player
// limits how many of its sounds play at once and gives each a heap. DS sequence players also
// restrict hardware channels. DS stream players store only the channels they play on. JAudio
// stores no players: its sound table's categories stand in for them, with no settings.

/** Player settings. null where the platform, or this kind of DS player, doesn't store one. */
export interface PlayerValues {
  /** How many of its sounds can play at once */
  playableSoundCount: number | null;
  /** Bytes of memory each of its sounds gets */
  heapSize: number | null;
  /** DS: a 16-bit mask of hardware channels its sequences may use. 0 allows any. */
  channelFlags: number | null;
  /** DS stream players: the hardware channel for each stream channel, in order */
  streamChannels: number[] | null;
}

export type PlayerSettingKey = keyof PlayerValues;

export interface PlayerRow extends PlayerValues {
  /** The game refers to the player by this index */
  index: number;
  name: string | null;
  /** name, or "Player 2" for an unnamed one */
  label: string;
  /** DS players play either sequences or streams. Elsewhere "all". */
  plays: "all" | "sequences" | "streams";
  soundCount: number;
  /** An original game player. Safe mode locks its name. */
  protected: boolean;
}

export interface PlayerList {
  platform: string;
  editRevision: number;
  /** The settings this archive's players store, used as the list's columns. None for JAudio. */
  settings: PlayerSettingKey[];
  players: PlayerRow[];
}

/** A stored setting's metadata. The value is on PlayerRow under key. */
export interface PlayerSetting {
  key: PlayerSettingKey;
  label: string;
  /** What it does, in a few words */
  summary: string;
  hint: string;
  min: number;
  max: number;
  /** False for display-only settings, like a DS stream player's channels */
  editable: boolean;
}

export interface PlayerSound { soundId: number; name: string; type: string }

/** What a player's sounds need of it (pysar_core/model/players.py) */
export interface PlayerNeeds {
  /** The largest heap any sound needs for files no group loads. size 0 for none. */
  heap: { size: number; sound: PlayerSound | null };
  /** DS only: the most channels any sound takes (sequence tracks or stream channels). psg means
      one uses the PSG channels 8-13. null elsewhere. */
  channels: { count: number; sound: PlayerSound | null; psg: boolean } | null;
  /** The first few of the unloadedCount sounds that outgrow its heap with files no group loads.
      The game may load them itself. */
  unloaded: PlayerShortfall[];
  unloadedCount: number;
  /** DS: the first few of the unplayableCount sounds it lacks channels for */
  unplayable: PlayerShortfall[];
  unplayableCount: number;
}

/** What a player lacks of what it takes */
export type PlayerLack = "heap" | "channels" | "psg" | "noise";

/** A sound the player falls short for */
export interface PlayerShortfall {
  sound: PlayerSound;
  /** Heap bytes it needs for files no group loads */
  heap: number;
  /** DS: the sequence channels it takes. 0 elsewhere. */
  channels: number;
  lacks: PlayerLack[];
  /** pysar_core's words for each shortfall */
  messages: string[];
}

export interface PlayerDetails extends PlayerRow {
  platform: string;
  editRevision: number;
  /** The settings this kind of player stores, in order */
  settings: PlayerSetting[];
  /** pysar_core check warnings, like a player with 0 playable sounds that sounds still use */
  warnings: string[];
  /** DS: the channels stream players use. A playing stream locks them. */
  streamedChannels: number[];
  /** False in archives that don't store item names */
  canRename: boolean;
  sounds: { count: number; first: PlayerSound[] };
  /** null if it couldn't be worked out, like when the archive kept changing meanwhile, or for a
      player that stores no settings */
  needs: PlayerNeeds | null;
}

/** Applied together as one undoable edit */
export interface PlayerPatch {
  name?: string;
  playableSoundCount?: number;
  heapSize?: number;
  channelFlags?: number;
}

export type PlayerEditResult = { error: string } | {
  changed: boolean;
  dirty: boolean;
  editRevision: number;
  details: PlayerDetails;
};
