import type { ListPermissions } from "./listEdits";

/**
 * Stored player settings. A setting is null when the platform or DS player
 * kind does not store it.
 */
export interface PlayerValues {
  /** Maximum simultaneous sounds. */
  playableSoundCount: number | null;

  /** Memory allocated per sound, in bytes. */
  heapSize: number | null;

  /**
   * DS: a 16-bit mask of hardware channels its sequences may use. 0 allows
   * any.
   */
  channelFlags: number | null;

  /**
   * DS stream players: the hardware channel for each stream channel, in order.
   */
  streamChannels: number[] | null;
}

export type PlayerSettingKey = keyof PlayerValues;

/** A player's settings and sound count for the Players list. */
export interface PlayerRow extends PlayerValues {
  /** Player index used by the game. */
  index: number;
  name: string | null;

  /** Stored name or a generated label such as "Player 2". */
  label: string;

  /** DS players play either sequences or streams. Elsewhere "all". */
  plays: "all" | "sequences" | "streams";
  soundCount: number;
}

/** An archive's players with the settings that can be shown as columns. */
export interface PlayerList {
  platform: string;
  editRevision: number;

  /**
   * The settings this archive's players store, used as the list's columns.
   * None for JAudio.
   */
  settings: PlayerSettingKey[];

  /** The list edits the archive takes: new, move, delete and rename. */
  can: ListPermissions;
  players: PlayerRow[];
}

/** A stored setting's metadata. The value is on PlayerRow under key. */
export interface PlayerSetting {
  key: PlayerSettingKey;
  label: string;

  /** Short description of the setting's effect. */
  summary: string;
  hint: string;
  min: number;
  max: number;

  /** False for display-only settings such as DS stream-player channels. */
  editable: boolean;
}

/** A sound assigned to a player. */
export interface PlayerSound {
  soundId: number;
  name: string;
  type: string;
}

/** Memory and channel requirements of the player's sounds. */
export interface PlayerNeeds {
  /**
   * The largest heap any sound needs for files no group loads. size 0 for
   * none.
   */
  heap: { size: number; sound: PlayerSound | null };

  /**
   * The greatest channel count needed by any sound on the DS. Sequence tracks
   * and stream channels both count. The psg flag means a sound needs PSG
   * channels 8-13. Null on other platforms.
   */
  channels: PlayerChannelNeeds | null;

  /**
   * The first few of the unloadedCount sounds that outgrow its heap with files
   * no group loads. The game may load them itself.
   */
  unloaded: PlayerShortfall[];
  unloadedCount: number;

  /** Preview of DS sounds lacking channels, out of unplayableCount sounds. */
  unplayable: PlayerShortfall[];
  unplayableCount: number;
}

/** A resource the player lacks for one of its sounds. */
export type PlayerLack = "heap" | "channels" | "psg" | "noise";

/** A sound whose memory or channel needs exceed its player's settings. */
export interface PlayerShortfall {
  sound: PlayerSound;

  /** Heap bytes needed for files that no group loads. */
  heap: number;

  /** DS: the sequence channels it takes. 0 elsewhere. */
  channels: number;
  lacks: PlayerLack[];

  /** Explanation of each resource shortfall. */
  messages: string[];
}

/** A player's editable settings and the resources its sounds need. */
export interface PlayerDetails extends PlayerRow {
  platform: string;
  editRevision: number;

  /** Supported settings in display order. */
  settings: PlayerSetting[];

  /**
   * pysar_core check warnings, like a player with 0 playable sounds that
   * sounds still use.
   */
  warnings: string[];

  /** DS: the channels stream players use. A playing stream locks them. */
  streamedChannels: number[];

  /** False when the archive cannot store player names. */
  canRename: boolean;
  sounds: { count: number; first: PlayerSound[] };

  /**
   * Null if resource needs could not be computed or the player stores no
   * settings. Computation can fail if the archive keeps changing.
   */
  needs: PlayerNeeds | null;
}

/** Player settings to change together as one undoable edit. */
export interface PlayerPatch {
  name?: string;
  playableSoundCount?: number;
  heapSize?: number;
  channelFlags?: number;
}

/** Updated player details after an edit, or the reason for refusal. */
export type PlayerEditResult =
  | { error: string }
  | {
      changed: boolean;
      dirty: boolean;
      editRevision: number;
      details: PlayerDetails;
    };

/** The largest DS channel requirement among a player's sounds. */
export interface PlayerChannelNeeds {
  count: number;
  sound: PlayerSound | null;
  psg: boolean;
}
