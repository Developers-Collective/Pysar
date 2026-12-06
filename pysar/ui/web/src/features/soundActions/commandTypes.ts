// The page state that decides whether a command can run, and the answer that
// each command derives from it.

import type { ArchiveProblems } from "../../../shared/archives";
import type { Platform } from "../../core/commands/commandTable";
import type { TabView } from "../../core/workspace/tabState";

/** Whether a command can run now, with a user-facing reason when disabled. */
export type Availability = { state: "enabled" } | { state: "disabled"; reason: string };

/** The facts about the focused sound that command availability needs. */
export interface ContextSound {
  soundId: number;
  name: string;
  soundType: string;

  /** Whether the sound plays nothing. */
  empty: boolean;
}

interface CommandPlayer {
  status: string;
  sound: boolean;
  looping: boolean;
  autoplay: boolean;
  canPrevious: boolean;
  canNext: boolean;

  /**
   * Whether the view in front plays with a player of its own, like the Waves
   * view. The fields above then describe that player. sound then says that
   * it has something to play or stop.
   */
  view?: boolean;
}

interface CommandSelection {
  soundId: number;
  name: string;
  soundType: string;
}

interface CommandArchive {
  id: string;
  family?: string;
  view: TabView;
  editing: boolean;

  /** Problems that the background check found in the archive. */
  problems?: ArchiveProblems | null;

  /** Whether this tab contains a standalone sound file. */
  file?: boolean;
}

/** A snapshot used to decide which commands can run. */
export interface CommandContext {
  platform: Platform;

  /** Active archive tab. null means no archive is active. */
  archive: CommandArchive | null;

  /** Whether the sound list is visible and can act on its selection. */
  list: boolean;

  /** Selected sounds with the focused sound first. */
  selection: readonly CommandSelection[];

  /** Focused sound. null means none. */
  focused: ContextSound | null;
  player: CommandPlayer;
  navigation: { canGoBack: boolean; canGoForward: boolean };
  detailsOpen: boolean;

  /** Whether the status bar is visible. */
  statusBar: boolean;

  /**
   * The title and enabled state of each command that the host runs, by
   * command ID. null until the host has answered.
   */
  host: Readonly<Record<string, { enabled: boolean; title: string }>> | null;

  /** Titles of web links available in the Help menu. */
  links: ReadonlySet<string>;
}
