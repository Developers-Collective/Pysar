// What the window's commands act on and what decides whether they can run.
// The window, the visible sound list and a view's own player register here.
// The shell's commands read the targets, and the host's menus hear of each
// change once.

import type { SoundRow } from "../../../shared/archives";
import type { TransferSound } from "../../../shared/pasting";
import { currentPlatform } from "../../core/commands/commandTable";
import { host, NotAvailableError } from "../../core/hostBridge";
import { selectedSounds } from "../../core/workspace/soundSelection";
import type { ArchiveTab, TabView } from "../../core/workspace/tabState";
import type { Anchor } from "../../ui/menus/menuModel";
import type { SoundPlayer } from "../player/SoundPlayer";
import { LEARN_LINKS } from "../start/startWords";
import type { CommandContext } from "./commandTypes";
import type { SoundActions } from "./soundActionTypes";

interface CommandNavigation {
  canGoBack: boolean;
  canGoForward: boolean;
  goBack(): void;
  goForward(): void;
}

/** Active window state and actions available to command handlers. */
export interface WindowTargets {
  tabs: readonly { id: string }[];
  select(id: string): void;
  toggleDetails(): void;
  navigation: CommandNavigation;
  player: SoundPlayer;

  /** The active tab. Without it the commands act as if no archive were open. */
  archive?: ArchiveTab | null;
  setView?(view: TabView): void;
  detailsOpen?: boolean;
  openSequence?(sound: SoundRow): void;

  /** Whether the status bar is visible. */
  statusBar?: boolean;
  toggleStatusBar?(): void;
}

/** Actions and anchors supplied by the visible sound list. */
export interface ListTarget {
  archiveId: string;
  actions: SoundActions;

  /** Return an anchor below the sound's row for popovers and menus. */
  anchorOf(soundId: number): Anchor;
}

/** What a view's own player can do right now. */
export interface ViewPlayerState {
  playing: boolean;

  /** Whether it has something to play or stop. */
  ready: boolean;
  looping: boolean;
  autoplay: boolean;
  canPrevious: boolean;
  canNext: boolean;
}

/**
 * A view's own player, like the Waves view's. While a view registers one,
 * the window's playback commands and the media keys act on it in place of
 * the sound player.
 */
export interface ViewPlayer {
  /** What it can do now. Commands read this each time they run. */
  state(): ViewPlayerState;

  /** Play the current item, or stop it while it plays. */
  toggle(): void;

  /** Play the current item from its start. */
  play(): void;
  stop(): void;

  /** Go to the item before or after the current one. */
  step(by: -1 | 1): void;
  setLoop(on: boolean): void;
  setAutoplay(on: boolean): void;
}

export let targets: WindowTargets | null = null;
export let list: ListTarget | null = null;
export let viewPlayer: ViewPlayer | null = null;
export let hostStates: CommandContext["host"] = null;

const PLAYING = new Set(["playing", "loading"]);
const listeners = new Set<() => void>();
let revision = 0;

function changed(): void {
  revision++;
  for (const listener of listeners) {
    listener();
  }
}

/**
 * Subscribe a listener for useSyncExternalStore. The listener runs when the
 * host's command states arrive and when the commands' targets change.
 */
export function subscribeCommands(listener: () => void): () => void {
  listeners.add(listener);

  return () => {
    listeners.delete(listener);
  };
}

export const commandRevision = (): number => revision;

export function setWindowTargets(next: WindowTargets): void {
  targets = next;
}

/** Register the visible sound list. Return the function that unregisters it. */
export function setListTarget(next: ListTarget): () => void {
  list = next;

  return () => {
    if (list === next) {
      list = null;
    }
  };
}

/** Register a view's own player. Return the function that unregisters it. */
export function setViewPlayer(next: ViewPlayer): () => void {
  viewPlayer = next;

  return () => {
    if (viewPlayer === next) {
      viewPlayer = null;
    }
  };
}

export function activeArchive(): ArchiveTab | null {
  return targets?.archive ?? null;
}

/** Return the selected sounds, or the inspected sound when none is selected. */
export function chosenSounds(archive: ArchiveTab): TransferSound[] {
  const selection = selectedSounds(archive.id);
  if (selection.length || !archive.inspected) {
    return selection;
  }

  const { sound_id: soundId, name, sound_type: soundType } = archive.inspected;

  return [{ soundId, name, soundType }];
}

// The archive's id and its chosen sounds as one key, like "tab-1/4,7".
function selectionKey(archive: ArchiveTab | null): string {
  if (!archive) {
    return "";
  }

  const ids = chosenSounds(archive).map(sound => sound.soundId);

  return `${archive.id}/${ids.join(",")}`;
}

// The state of a view's own player while one is registered, or else of the
// sound player.
function playerState(): CommandContext["player"] {
  if (viewPlayer) {
    return ownPlayer(viewPlayer.state());
  }

  const state = targets?.player.getSnapshot();

  return {
    status: state?.status ?? "idle",
    sound: Boolean(state?.sound),
    looping: state?.looping ?? false,
    autoplay: state?.autoplay ?? false,
    canPrevious: targets?.player.canSkip(-1) ?? false,
    canNext: targets?.player.canSkip(1) ?? false,
  };
}

// A view's own player in the shape of the sound player's state.
function ownPlayer(state: ViewPlayerState): CommandContext["player"] {
  return {
    status: state.playing ? "playing" : "idle",
    sound: state.ready || state.playing,
    looping: state.looping,
    autoplay: state.autoplay,
    canPrevious: state.canPrevious,
    canNext: state.canNext,
    view: true,
  };
}

// The labels of the Learn links that open a web page.
function webLinks(): Set<string> {
  const labels = new Set<string>();
  for (const link of LEARN_LINKS) {
    if ("url" in link) {
      labels.add(link.label);
    }
  }

  return labels;
}

/** Capture the page state that decides which commands are available. */
export function commandContext(): CommandContext {
  const archive = activeArchive();
  const focused = archive?.inspected ?? null;
  const listShown = archive?.view === "sounds" && !archive.sequence && list?.archiveId === archive.id;

  return {
    platform: currentPlatform(),
    archive: archive && {
      id: archive.id,
      family: archive.family,
      view: archive.view,
      editing: Boolean(archive.sequence),
      problems: archive.problems,
      file: Boolean(archive.file),
    },
    list: listShown,
    selection: archive ? chosenSounds(archive) : [],
    focused: focused && {
      soundId: focused.sound_id,
      name: focused.name,
      soundType: focused.sound_type,
      empty: Boolean(focused.empty),
    },
    player: playerState(),
    navigation: {
      canGoBack: targets?.navigation.canGoBack ?? false,
      canGoForward: targets?.navigation.canGoForward ?? false,
    },
    detailsOpen: targets?.detailsOpen ?? false,
    statusBar: targets?.statusBar ?? true,
    host: hostStates,
    links: webLinks(),
  };
}

/**
 * Ask the host for the states of its commands. The search field calls this
 * when it enters command mode, with text that starts with ">".
 */
export function refreshCommandContext(): void {
  void host<Record<string, { enabled: boolean; title: string }>>("getCommandStates").then(
    states => {
      hostStates = states;
      changed();
    },
    (error: unknown) => {
      if (!(error instanceof NotAvailableError)) {
        console.error(error);
      }
    },
  );
}

// The targets that the subscribers last heard of.
let noticed = "";

/**
 * Tell the subscribers when the commands' targets changed: the archive in
 * front, its view, its edits or the chosen sounds. The toolbar's sound actions
 * redraw from it.
 */
function noticeTargets(): void {
  const archive = activeArchive();
  const place = archive && [archive.view, Boolean(archive.sequence), archive.readOnly, archive.editRevision];
  const key = JSON.stringify([selectionKey(archive), list?.archiveId ?? null, place]);
  if (key === noticed) {
    return;
  }

  noticed = key;
  changed();
}

// What the host's menus last heard, kept to skip telling them the same again.
let reported = "";
let reporting = false;

/**
 * Tell the host's menus what the page shows, once per change. The page's own
 * subscribers hear of changed targets too. Call it after renders and player
 * changes.
 */
export function reportCommandContext(): void {
  if (reporting) {
    return;
  }

  reporting = true;
  queueMicrotask(() => {
    reporting = false;
    noticeTargets();

    const context = commandContext();
    const { archive, player } = context;

    let view: string | null = null;
    if (archive) {
      view = archive.editing ? "editor" : archive.view;
    }

    // The Sound menu's items take one sound, and some only a sequence.
    const selected = context.list ? context.selection.length : 0;
    const single = selected === 1;
    const summary = {
      family: archive?.family ?? null,
      view,
      selected,
      single,
      sequence: single && context.focused?.soundType === "SEQ",
      details: context.detailsOpen,
      statusBar: context.statusBar,
      playing: PLAYING.has(player.status),
      sound: player.sound,
      looping: player.looping,
      autoplay: player.autoplay,
      previous: player.canPrevious,
      next: player.canNext,
      back: context.navigation.canGoBack,
      forward: context.navigation.canGoForward,
    };
    const text = JSON.stringify(summary);
    if (text === reported) {
      return;
    }

    reported = text;

    // After a failure the next report sends the summary again. A host without
    // menus would only fail again, so it doesn't get the same summary twice.
    void host("setCommandContext", summary).catch((error: unknown) => {
      if (!(error instanceof NotAvailableError)) {
        reported = "";
      }
    });
  });
}
