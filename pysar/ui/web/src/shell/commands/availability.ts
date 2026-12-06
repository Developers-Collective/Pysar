// Decide command availability and labels from a snapshot of the page.
// Command mode and menus use the same decisions as keyboard shortcuts.

import { type CommandSpec, titleOf } from "../../core/commands/commandTable";
import { viewName } from "../../core/workspace/sidebarState";
import type { TabView } from "../../core/workspace/tabState";
import { problemsNote } from "../../features/repairing/repairModel";
import { replaceTitle } from "../../features/soundActions/actionWords";
import { type Availability, type CommandContext } from "../../features/soundActions/commandTypes";
import { VERSION_CONTROL_UNAVAILABLE } from "../shellWords";
import {
  ALTO_EVENTS_ONLY,
  emptySound,
  HOST_REASONS,
  missingAltoView,
  NO_ARCHIVE,
  NO_BACK,
  NO_FORWARD,
  NO_LINK,
  NO_NEXT_SOUND,
  NO_PREVIOUS_SOUND,
  NO_SOUND,
  NOT_AVAILABLE,
  NOT_IN_LIST,
  NOTHING_AFTER,
  NOTHING_BEFORE,
  NOTHING_PLAYING,
  NOTHING_TO_PLAY,
  ONE_AT_A_TIME,
  ONE_SOUND_FILE,
  SEQUENCE_ONLY,
  SEQUENCE_WAVES_ONLY,
  SOUND_FILE_ONLY,
} from "./commandWords";

const ENABLED: Availability = { state: "enabled" };
const disabled = (reason: string): Availability => ({ state: "disabled", reason });

// Host commands that need a tab. Used until the host has answered.
const HOST_NEEDS_ARCHIVE = new Set([
  "file.save",
  "file.saveAs",
  "file.closeTab",
  "edit.undo",
  "edit.redo",
  "window.moveTab",
]);

const PLAYING = new Set(["playing", "loading"]);

/** Determine whether a command can run and explain any restriction. */
export function availability(spec: CommandSpec, context: CommandContext): Availability {
  if (spec.runs === "host") {
    return hostAvailability(spec.id, context);
  }

  const [group, name] = spec.id.split(".") as [string, string];
  if (group === "view" && isView(name)) {
    return viewAvailability(name, context);
  }

  if (group === "playback") {
    return playbackAvailability(spec.id, context);
  }

  const { archive, focused } = context;
  switch (spec.id) {
    case "file.newSound":
    case "file.applyPatch":
    case "file.exportPatch":
    case "file.checkArchive":
    case "edit.paste":
      if (!archive) {
        return disabled(NO_ARCHIVE);
      }

      return archive.file ? disabled(ONE_SOUND_FILE) : ENABLED;
    case "file.exportSounds":
    case "edit.copy":
    case "edit.find":
    case "view.details":
      return archive ? ENABLED : disabled(NO_ARCHIVE);
    case "file.addToArchive":
      return archive?.file ? ENABLED : disabled(SOUND_FILE_ONLY);
    case "edit.selectAll":
      if (!archive) {
        return disabled(NO_ARCHIVE);
      }

      return context.list ? ENABLED : disabled(NOT_IN_LIST);
    case "sound.delete":
    case "sound.duplicate":
      return soundReady(context, false) ?? ENABLED;
    case "sound.rename":
    case "sound.changeKind":
    case "sound.replace":
    case "sound.findUsages":
    case "sound.details":
    case "sound.play":
      return soundReady(context, true) ?? ENABLED;
    case "sound.openEditor":
      return soundReady(context, true) ?? (focused?.soundType === "SEQ" ? ENABLED : disabled(SEQUENCE_ONLY));
    case "sound.replaceWaves":
      return soundReady(context, true) ?? (focused?.soundType === "SEQ" ? ENABLED : disabled(SEQUENCE_WAVES_ONLY));
    case "view.back":
      return context.navigation.canGoBack ? ENABLED : disabled(NO_BACK);
    case "view.forward":
      return context.navigation.canGoForward ? ENABLED : disabled(NO_FORWARD);
    case "view.reveal":
      if (!archive) {
        return disabled(NO_ARCHIVE);
      }

      return focused ? ENABLED : disabled(NO_SOUND);
    case "help.whatsNew":
      return context.links.has(spec.title) ? ENABLED : disabled(NO_LINK);
    default:
      return ENABLED;
  }
}

function hostAvailability(id: string, context: CommandContext): Availability {
  const { archive } = context;
  const said = context.host?.[id];
  if (!said) {
    return !archive && HOST_NEEDS_ARCHIVE.has(id) ? disabled(NO_ARCHIVE) : ENABLED;
  }

  if (said.enabled) {
    return ENABLED;
  }

  const fallback = archive ? NOT_AVAILABLE : NO_ARCHIVE;

  return disabled(HOST_REASONS[id] ?? fallback);
}

function playbackAvailability(id: string, context: CommandContext): Availability {
  const { archive, focused, player } = context;
  switch (id) {
    case "playback.toggle":
    case "playback.fromStart":
      if (player.sound) {
        return ENABLED;
      }

      if (!archive) {
        return disabled(NO_ARCHIVE);
      }

      // A view's own player plays its own items, never the list's sound.
      if (player.view) {
        return disabled(NOTHING_TO_PLAY);
      }

      if (!focused) {
        return disabled(NO_SOUND);
      }

      return focused.empty ? disabled(emptySound(focused.soundId)) : ENABLED;
    case "playback.stop":
      return player.sound ? ENABLED : disabled(NOTHING_PLAYING);
    case "playback.previous":
      if (player.canPrevious) {
        return ENABLED;
      }

      return disabled(player.view ? NOTHING_BEFORE : NO_PREVIOUS_SOUND);
    case "playback.next":
      if (player.canNext) {
        return ENABLED;
      }

      return disabled(player.view ? NOTHING_AFTER : NO_NEXT_SOUND);
    default:
      return ENABLED;
  }
}

/**
 * Return a disabled reason when the sound selection cannot support an action.
 *
 * Return null when the selection is ready. Pass one for actions that reject
 * selections of more than one sound.
 */
function soundReady({ archive, list, selection, focused }: CommandContext, one: boolean): Availability | null {
  if (!archive) {
    return disabled(NO_ARCHIVE);
  }

  if (!list) {
    return disabled(NOT_IN_LIST);
  }

  if (!focused && !selection.length) {
    return disabled(NO_SOUND);
  }

  if (one && selection.length > 1) {
    return disabled(ONE_AT_A_TIME);
  }

  return null;
}

const VIEWS: readonly TabView[] = ["sounds", "events", "banks", "waves", "groups", "players", "history", "problems"];
const isView = (name: string): name is TabView => (VIEWS as readonly string[]).includes(name);

function viewAvailability(view: TabView, { archive }: CommandContext): Availability {
  if (view === "history") {
    return disabled(VERSION_CONTROL_UNAVAILABLE);
  }

  if (!archive) {
    return disabled(NO_ARCHIVE);
  }

  const alto = archive.family === "Alto";
  if (view === "events" && !alto) {
    return disabled(ALTO_EVENTS_ONLY);
  }

  if ((view === "banks" || view === "waves") && alto) {
    return disabled(missingAltoView(view));
  }

  return ENABLED;
}

/** Return a command's current label, such as "Pause" or "Hide details". */
export function titleIn(spec: CommandSpec, context: CommandContext): string {
  const { player } = context;
  switch (spec.id) {
    case "view.players":
      return viewName("players", context.archive?.family);
    case "playback.toggle":
      return PLAYING.has(player.status) ? "Pause" : "Play";
    case "playback.loop":
      return player.looping ? "Turn off loop" : "Turn on loop";
    case "playback.autoplay":
      return player.autoplay ? "Turn off autoplay" : "Turn on autoplay";
    case "view.details":
      return context.detailsOpen ? "Hide details" : "Show details";
    case "view.statusBar":
      return context.statusBar ? "Hide status bar" : "Show status bar";
    case "sound.replace":
      return replaceTitle(context.focused?.soundType ?? "");
  }

  // A host command shows its menu item's current title, like Hide sidebar.
  const said = context.host?.[spec.id]?.title;
  if (spec.runs === "host" && said) {
    return said;
  }

  return titleOf(spec, context.platform);
}

/**
 * Return the note after a command's title, such as "361 problems found".
 *
 * Only Check archive has a note. Other commands return null.
 */
export function noteIn(spec: CommandSpec, context: CommandContext): string | null {
  return spec.id === "file.checkArchive" ? problemsNote(context.archive?.problems) : null;
}
