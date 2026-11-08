// Alto BGM events for the Events view (pysar/ui/playback/alto_events.py). An event plays as a
// snapshot of its initial selection, or live with properties the page can change while it plays.

export type AltoValue = boolean | number | string;
export type AltoProperties = Record<string, AltoValue>;
/** kind can be a type Pysar doesn't interpret, like BeatUnits. It's edited as a number or text like its initial
    value. name is null when no game file names the property. */
export interface AltoProperty { id: string; kind: string; initial: AltoValue; name?: string | null; nameHash: string }
export interface AltoEventSummary { name: string; properties: AltoProperty[]; nodes: number }
export interface AltoEvents { available: boolean; events: AltoEventSummary[]; globals: AltoProperty[]; error?: string }
export interface AltoEvent {
  name: string;
  layers: { key: string; assetName: string; volume: number; pitch: number; path: string | null }[];
  waiting: string[];
  problems: string[];
  warnings: string[];
  duration: number | null;
}
export type AltoEventPreview = { token: string; name: string; duration: number | null; error?: never } | { error: string; token?: never };

export type AltoLivePreview = { token: string; name: string; error?: never } | { error: string; token?: never };
export interface AltoLiveState {
  revision: number;
  elapsed: number;
  active: { nodeId: string; key: string; assetName: string; volume: number }[];
  waiting: string[];
  properties: AltoProperties;
  problems: string[];
  warnings: string[];
  ended: boolean;
}
export type AltoLiveStatus = AltoLiveState | { error: string };
export type AltoLiveUpdate = { error: null; revision: number } | { error: string; revision?: never };
