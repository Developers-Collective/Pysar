export type AltoValue = boolean | number | string;
export type AltoProperties = Record<string, AltoValue>;

/**
 * A BGM property's initial value and optional game name.
 */
export interface AltoProperty {
  id: string;
  kind: string;
  initial: AltoValue;
  name?: string | null;
  nameHash: string;
}

/** A BGM event with the properties a preview can change. */
export interface AltoEventSummary {
  name: string;
  properties: AltoProperty[];
  nodes: number;
}

/** The BGM events and global properties available in an Alto collection. */
export interface AltoEvents {
  available: boolean;
  events: AltoEventSummary[];
  globals: AltoProperty[];
  error?: string;
}

/** The layers selected for one BGM event preview and any missing assets. */
export interface AltoEvent {
  name: string;
  layers: AltoEventLayer[];
  waiting: string[];
  problems: string[];
  warnings: string[];
  duration: number | null;
}

/** A prepared BGM snapshot to play by token, or a preparation error. */
export type AltoEventPreview =
  | {
      token: string;
      name: string;
      duration: number | null;
      error?: never;
    }
  | { error: string; token?: never };

/** A prepared BGM session whose properties can change during playback. */
export type AltoLivePreview =
  | {
      token: string;
      name: string;
      error?: never;
    }
  | { error: string; token?: never };

/** The active layers and properties at one revision of a live BGM preview. */
export interface AltoLiveState {
  revision: number;
  elapsed: number;
  active: AltoActiveLayer[];
  waiting: string[];
  properties: AltoProperties;
  problems: string[];
  warnings: string[];
  ended: boolean;
}
export type AltoLiveStatus = AltoLiveState | { error: string };
export type AltoLiveUpdate = { error: null; revision: number } | { error: string; revision?: never };

/** A selected recording with its playback settings and resolved file path. */
export interface AltoEventLayer {
  key: string;
  assetName: string;
  volume: number;
  pitch: number;
  path: string | null;
}

/** A currently playing BGM layer identified by its event node. */
export interface AltoActiveLayer {
  nodeId: string;
  key: string;
  assetName: string;
  volume: number;
}
