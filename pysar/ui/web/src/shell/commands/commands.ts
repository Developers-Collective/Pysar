// Run the commands of shared/commands.json once availability() allows them.
// Page commands act here on the window's targets. Host commands go to Python
// through desktop.runCommand.

import type { SoundRow } from "../../../shared/archives";
import type { TransferSound } from "../../../shared/pasting";
import { noteAction } from "../../core/actionTrail";
import { COMMANDS, type CommandSpec, commandSpec, type KeyPress } from "../../core/commands/commandTable";
import { showError } from "../../core/pageErrors";
import { selectAllSounds } from "../../core/workspace/soundSelection";
import type { TabView } from "../../core/workspace/tabState";
import { SHORTCUTS } from "../../features/help/helpModel";
import { openReport } from "../../features/reporting/reportRequests";
import {
  activeArchive,
  chosenSounds,
  commandContext,
  hostStates,
  list,
  targets,
  viewPlayer,
} from "../../features/soundActions/commandContext";
import { type Availability, type CommandContext } from "../../features/soundActions/commandTypes";
import type { SoundActions } from "../../features/soundActions/soundActionTypes";
import { openLink } from "../../features/start/startHost";
import { LEARN_LINKS } from "../../features/start/startWords";
import type { Anchor } from "../../ui/menus/menuModel";
import { errorToast, showToast } from "../../ui/notify/Toasts";
import { focusArchiveSearch, openCommandMode } from "../search/searchFocus";
import { runHostCommand } from "../shellHost";
import { OPEN_HELP_FAILED } from "../shellWords";
import { availability } from "./availability";

/** Dispatch a local host-shaped event to reuse the menu request listeners. */
function emitHere(name: string): void {
  window.dispatchEvent(
    new CustomEvent("gui:event", {
      detail: {
        name,
        payload: { id: activeArchive()?.id ?? null },
      },
    }),
  );
}

type Run = (press?: KeyPress, at?: Anchor) => void;
type SoundAct = (actions: SoundActions, focused: SoundRow, sounds: TransferSound[], at: Anchor) => void;

function soundRun(act: SoundAct): Run {
  return (_, at) => {
    const archive = activeArchive();
    const focused = archive?.inspected;
    if (!archive || !list || !focused) {
      return;
    }

    act(list.actions, focused, chosenSounds(archive), at ?? list.anchorOf(focused.sound_id));
  };
}

// The toolbar's Replace button doesn't say what it replaces. On a sequence it
// asks under the button whether to replace the notes or the waves. Shortcuts
// and command mode have a command for each and ask nothing.
const replaceRun: Run = (_, at) => {
  const focused = activeArchive()?.inspected;
  if (!list || !focused) {
    return;
  }

  if (at && focused.sound_type === "SEQ") {
    list.actions.replaceChoice(focused, at);
  } else {
    list.actions.replace(focused);
  }
};

function viewRun(view: TabView): Run {
  return () => targets?.setView?.(view);
}

/**
 * Build an action that opens the named Learn link in a browser.
 *
 * Documentation has no URL because it opens in the help window.
 */
function linkRun(label: string): Run {
  return () => {
    const link = LEARN_LINKS.find(each => each.label === label);
    if (link && "url" in link) {
      void openLink(link.url).catch((error: unknown) => showToast(errorToast(error)));
    }
  };
}

// Play the focused sound from position. A null position toggles it instead.
function playFocused(position: number | null): void {
  const archive = activeArchive();
  const focused = archive?.inspected;
  if (!targets || !archive || !focused) {
    return;
  }

  if (position === null && list?.archiveId === archive.id) {
    list.actions.play(focused);
  } else if (position === null) {
    targets.player.toggle(archive.id, focused);
  } else {
    void targets.player.play(archive.id, focused, position);
  }
}

// A view's own player steps through its items. The sound player steps through
// the list it plays from.
function skip(by: -1 | 1): void {
  if (viewPlayer) {
    viewPlayer.step(by);
  } else {
    void targets?.player.skip(by);
  }
}

const RUNS: Record<string, Run> = {
  "file.newSound": () => emitHere("desktop.newSoundRequested"),
  "file.newArchive": () => emitHere("desktop.newArchiveRequested"),
  "file.newStreamFile": () => emitHere("desktop.newStreamFileRequested"),
  "file.newWaveFile": () => emitHere("desktop.newWaveFileRequested"),
  "file.addToArchive": () => emitHere("desktop.addToArchiveRequested"),
  "file.exportSounds": () => emitHere("desktop.exportSoundsRequested"),
  "file.applyPatch": () => emitHere("desktop.applyPatchRequested"),
  "file.exportPatch": () => emitHere("desktop.exportPatchRequested"),
  "file.checkArchive": () => emitHere("desktop.checkArchiveRequested"),
  "edit.copy": () => emitHere("desktop.copySoundsRequested"),
  "edit.paste": () => emitHere("desktop.pasteSoundsRequested"),
  "edit.selectAll": () => {
    selectAllSounds();
  },
  "edit.find": () => {
    focusArchiveSearch();
  },
  "edit.commands": () => {
    openCommandMode();
  },
  "sound.rename": soundRun((actions, focused) => actions.rename(focused)),
  "sound.delete": soundRun((actions, _, sounds) => actions.remove(sounds)),
  "sound.duplicate": soundRun((actions, _, sounds) => actions.duplicate(sounds)),
  "sound.replace": replaceRun,
  "sound.replaceWaves": soundRun((actions, focused) => actions.replaceWaves(focused)),
  "sound.changeKind": soundRun((actions, focused, _, at) => actions.changeKind(focused, at)),
  "sound.findUsages": soundRun((actions, focused, _, at) => actions.usages(focused, at)),
  "sound.details": soundRun((actions, focused) => actions.details(focused)),
  "sound.play": soundRun((actions, focused) => actions.play(focused)),
  "sound.openEditor": () => {
    const focused = activeArchive()?.inspected;
    if (focused) {
      targets?.openSequence?.(focused);
    }
  },
  "view.sounds": viewRun("sounds"),
  "view.events": viewRun("events"),
  "view.banks": viewRun("banks"),
  "view.waves": viewRun("waves"),
  "view.groups": viewRun("groups"),
  "view.players": viewRun("players"),
  "view.history": viewRun("history"),
  "view.problems": viewRun("problems"),
  "view.details": () => targets?.toggleDetails(),
  "view.statusBar": () => targets?.toggleStatusBar?.(),
  "view.back": () => targets?.navigation.goBack(),
  "view.forward": () => targets?.navigation.goForward(),
  "view.reveal": () => emitHere("desktop.revealSoundRequested"),
  "view.tab": press => {
    const tabs = targets?.tabs ?? [];
    const tab = press?.key === "9" ? tabs.at(-1) : tabs[Number(press?.key) - 1];
    if (tab) {
      targets?.select(tab.id);
    }
  },
  "playback.toggle": () => {
    if (viewPlayer) {
      viewPlayer.toggle();
    } else if (targets?.player.getSnapshot().sound) {
      targets.player.toggle();
    } else {
      playFocused(null);
    }
  },
  "playback.fromStart": () => {
    const state = targets?.player.getSnapshot();
    if (viewPlayer) {
      viewPlayer.play();
    } else if (state?.documentId && state.sound) {
      void targets!.player.play(state.documentId, state.sound, 0, false, state.list);
    } else {
      playFocused(0);
    }
  },
  "playback.stop": () => (viewPlayer ?? targets?.player)?.stop(),
  "playback.previous": () => skip(-1),
  "playback.next": () => skip(1),
  "playback.loop": () => {
    if (viewPlayer) {
      viewPlayer.setLoop(!viewPlayer.state().looping);
    } else {
      targets?.player.setLoop(!targets.player.getSnapshot().looping);
    }
  },
  "playback.autoplay": () => {
    if (viewPlayer) {
      viewPlayer.setAutoplay(!viewPlayer.state().autoplay);
    } else {
      targets?.player.setAutoplay(!targets.player.getSnapshot().autoplay);
    }
  },
  "help.shortcuts": () => {
    void window.desktop.openHelp(SHORTCUTS).catch((error: unknown) => showError(OPEN_HELP_FAILED, error));
  },
  "help.whatsNew": linkRun("What's new"),
  "help.report": () => openReport({}),
};

/** Return whether the page has its own action for this command ID. */
export const runsHere = (id: string): boolean => id in RUNS;

/**
 * Run a command if it is available and return whether an action started.
 *
 * Pass press for commands whose target depends on the key, such as tab
 * numbers. A sound command opens its menu at the focused row. Pass at to
 * open it at the control that ran the command instead.
 */
export function runCommand(id: string, press?: KeyPress, at?: Anchor): boolean {
  const spec = commandSpec(id);
  if (availability(spec, commandContext()).state === "disabled") {
    return false;
  }

  noteAction("command", id);
  if (spec.runs === "host") {
    void runHostCommand(id).catch((error: unknown) => showToast(errorToast(error)));
    return true;
  }

  const run = RUNS[id];
  if (!run) {
    return false;
  }

  run(press, at);
  return true;
}

/** A command definition paired with its availability in the current window. */
export interface PaletteEntry {
  spec: CommandSpec;
  availability: Availability;
}

/** List command mode entries with their current availability. */
export function paletteCommands(context: CommandContext): PaletteEntry[] {
  const listed = COMMANDS.filter(spec => inPalette(spec, context));

  return listed.map(spec => ({ spec, availability: availability(spec, context) }));
}

// Return whether command mode lists a command. Host commands missing from
// the host's report are left out once that report has arrived.
function inPalette(spec: CommandSpec, context: CommandContext): boolean {
  if (spec.palette === false || spec.debug) {
    return false;
  }

  if (spec.platforms && !spec.platforms.includes(context.platform)) {
    return false;
  }

  if (spec.runs === "host") {
    return !hostStates || spec.id in hostStates;
  }

  return spec.id in RUNS;
}
