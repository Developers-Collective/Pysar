import { useEffect, useLayoutEffect, useRef } from "react";
import { commandForKey, commandSpec, currentPlatform } from "../core/commands/commandTable";
import type { SoundPlayer } from "../features/player/SoundPlayer";
import {
  reportCommandContext,
  setWindowTargets,
  viewPlayer,
  type WindowTargets,
} from "../features/soundActions/commandContext";
import { runCommand } from "./commands/commands";
import { onCommandRequested } from "./shellHost";

/** Current targets for window shortcuts and commands. */
export type GlobalKeyTargets = WindowTargets;

/**
 * Run window shortcuts and commands from the host's menus.
 *
 * The command table supplies the window shortcuts. Media keys also work in
 * text fields. The mouse's back and forward buttons switch between the sound
 * list and its last opened sequence. Menu availability follows the current
 * targets and playback state.
 */
export function useGlobalKeys(targets: GlobalKeyTargets): void {
  // Window listeners are installed once and need the latest player.
  const current = useRef(targets);
  current.current = targets;

  // Commands read the targets outside React. After every render, tell the
  // host's menus which commands can run.
  useLayoutEffect(() => setWindowTargets(targets));
  useEffect(() => reportCommandContext());

  useEffect(() => {
    const platform = currentPlatform();

    function onKeyDown(event: KeyboardEvent): void {
      if (event.defaultPrevented || event.isComposing) {
        return;
      }

      // Media keys work everywhere, even in a text field.
      if (mediaKey(event.key, current.current.player)) {
        event.preventDefault();
        return;
      }

      if (modalOpen()) {
        return;
      }

      const spec = commandForKey(event, "windowKeys", platform);
      if (!spec) {
        return;
      }

      // Text fields keep ordinary characters such as ? and /. Only commands
      // marked inFields may run there with Ctrl or Cmd held.
      const modified = event.ctrlKey || event.metaKey;
      if (typing(event.target) && !(spec.inFields && modified)) {
        return;
      }

      if (runCommand(spec.id, event)) {
        event.preventDefault();
      }
    }

    // The mouse's back (3) and forward (4) buttons run Back and Forward.
    // onMouseDown stops their press too, or WebView2 navigates the page.
    function onMouseUp(event: MouseEvent): void {
      if (event.button !== 3 && event.button !== 4) {
        return;
      }

      event.preventDefault();
      runCommand(event.button === 3 ? "view.back" : "view.forward");
    }

    function onMouseDown(event: MouseEvent): void {
      if (event.button === 3 || event.button === 4) {
        event.preventDefault();
      }
    }

    // Python's menus ask for the commands the page runs.
    const stopRequests = onCommandRequested(({ command }) => {
      if (typeof command === "string" && commandSpec(command).runs !== "host") {
        runCommand(command);
      }
    });

    // Menu availability follows the playback state too.
    const stopPlayer = current.current.player.subscribe(reportCommandContext);

    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("mouseup", onMouseUp);
    window.addEventListener("mousedown", onMouseDown);

    return () => {
      stopRequests();
      stopPlayer();
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("mouseup", onMouseUp);
      window.removeEventListener("mousedown", onMouseDown);
    };
  }, []);
}

// Run a media key on the front view's own player, like the Waves view's, or
// else on the window's sound player. Return whether the key was a media key.
function mediaKey(key: string, player: SoundPlayer): boolean {
  const control = viewPlayer ?? {
    toggle: () => player.toggle(),
    step: (by: -1 | 1) => void player.skip(by),
    stop: () => player.stop(),
  };

  if (key === "MediaPlayPause") {
    control.toggle();
  } else if (key === "MediaTrackNext") {
    control.step(1);
  } else if (key === "MediaTrackPrevious") {
    control.step(-1);
  } else if (key === "MediaStop") {
    control.stop();
  } else {
    return false;
  }

  return true;
}

function typing(target: EventTarget | null): boolean {
  return (
    target instanceof Element &&
    target.closest('input, textarea, select, [contenteditable=""], [contenteditable="true"], .cm-editor') !== null
  );
}

// Menus, sheets and popovers are modal <dialog>s. Their own keys win.
function modalOpen(): boolean {
  return document.querySelector("dialog[open]") !== null;
}
