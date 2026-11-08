import type { ArchiveTab } from "./useArchiveTabs";

// Shared types and sizes for the tab strip (ArchiveTabs.tsx)
export const MIN_TAB_WIDTH = 112;
export const TAB_WIDTH = 232;
export const TAB_GAP = 4;

export type StripTab = Pick<ArchiveTab, "id" | "title" | "subtitle" | "qualifier" | "customName" | "path" | "platform" | "family" | "sdkFamily" | "readOnly" | "inner" | "dirty" | "sequenceDraftCount" | "arrivedAt" | "game">;

/** Tab actions, implemented by useArchiveTabs */
export interface TabActions {
  select(id: string): void;
  close(id: string): void;
  move(id: string, index: number): void;
  open(): void;
  closeOthers(id: string): void;
  /** Shows the archive's file in the file manager */
  reveal(id: string): void;
  /** Sets a custom tab name, or resets it with null */
  rename(id: string, name: string | null): void;
  /** A tab from another window has been placed at arrivedAt */
  placed(id: string): void;
}

export const reducedMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
