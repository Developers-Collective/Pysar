import type { ArchiveTab } from "./tabState";

// Tabs shrink from TAB_WIDTH down to MIN_TAB_WIDTH as the strip fills.
export const MIN_TAB_WIDTH = 112;
export const TAB_WIDTH = 232;

// Space between neighbouring tabs in CSS px.
export const TAB_GAP = 4;

/** Archive fields needed to render and place a strip tab. */
export type StripTab = Pick<
  ArchiveTab,
  | "id"
  | "title"
  | "subtitle"
  | "qualifier"
  | "customName"
  | "path"
  | "platform"
  | "family"
  | "sdkFamily"
  | "readOnly"
  | "inner"
  | "dirty"
  | "sequenceDraftCount"
  | "arrivedAt"
  | "game"
  | "file"
>;

/** Actions available on tabs in the strip. */
export interface TabActions {
  select(id: string): void;
  close(id: string): void;
  move(id: string, index: number): void;
  open(): void;
  closeOthers(id: string): void;

  /** Show the archive's file in the file manager. */
  reveal(id: string): void;

  /** Set a custom tab name, or reset it with null. */
  rename(id: string, name: string | null): void;

  /** Acknowledge that an incoming tab has been placed at arrivedAt. */
  placed(id: string): void;
}

export const reducedMotion = (): boolean => matchMedia("(prefers-reduced-motion: reduce)").matches;
