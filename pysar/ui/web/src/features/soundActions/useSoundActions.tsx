// The sound list's actions and the popovers and sheet that they open. The list
// takes some command keys itself: the menus' Ctrl+D and Ctrl+R arrive here
// first while the list has the focus.

import {
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import type { SoundRow } from "../../../shared/archives";
import type { TransferSound } from "../../../shared/pasting";
import { commandForKey, commandSpec, currentPlatform, shortcutText } from "../../core/commands/commandTable";
import { soundLabel } from "../../core/wording/words";
import { ContextMenu, type ContextMenuItem } from "../../ui/menus/ContextMenu";
import { errorToast, showToast } from "../../ui/notify/Toasts";
import { undoOf } from "../../ui/notify/undo";
import { openNewSound } from "../creating/newSound";
import { openSoundExport } from "../exporting/soundExport";
import { showCopyToast } from "../pasting/CopyToast";
import { copySounds } from "../pasting/pasteHost";
import { accentKind, copiedMessage } from "../pasting/pasteWords";
import { openReplace } from "../replacing/replace";
import { openReplaceWaves } from "../replacing/replaceWaves";
import {
  addedToast,
  changeKindTitle,
  deletedToast,
  noKindChange,
  REPLACE_WAVES,
  replaceTitle,
  silencedToast,
} from "./actionWords";
import { reportCommandContext, setListTarget } from "./commandContext";
import { DeleteSheet } from "./DeleteSheet";
import { offerActions, publishRename } from "./listOffer";
import {
  type DeletePlan,
  deletePlan,
  deleteSounds,
  duplicateSounds,
  type KindChoices,
  silenceSounds,
  soundKinds,
  soundUsages,
  startKindChange,
} from "./soundActionsHost";
import type { ActionList, Renaming, Shown, SoundActions, SoundNameEditor } from "./soundActionTypes";
import { UsagesPopover } from "./UsagesPopover";
import { useRenaming } from "./useRenaming";

const SOUND_KEYS = ["sound.rename", "sound.delete", "sound.duplicate", "sound.replace", "sound.findUsages"].map(
  commandSpec,
);

const failed = (reason: unknown): void => showToast(errorToast(reason));

/**
 * Start changing a sound's type as a job. The job's toast says how it ended
 * and offers Undo. Only a refusal shows here.
 */
function changeKindTo(archiveId: string, row: SoundRow, kind: string): void {
  void startKindChange(archiveId, row.sound_id, kind).then(started => {
    if ("error" in started) {
      showToast(errorToast(started));
    }
  }, failed);
}

/** Silence sounds and show a toast that offers Undo. */
function silenceNow(archiveId: string, ids: number[]): void {
  void silenceSounds(archiveId, ids).then(result => {
    if (result.error !== undefined) {
      showToast(errorToast(result));
      return;
    }

    showToast({ text: silencedToast(result.silenced), undo: undoOf(archiveId, result.undo) });
  }, failed);
}

/** Delete sounds and show a toast that offers Undo. */
function deleteNow(archiveId: string, ids: number[]): void {
  void deleteSounds(archiveId, ids).then(result => {
    if (result.error !== undefined) {
      showToast(errorToast(result));
      return;
    }

    showToast({ text: deletedToast(result.deleted), undo: undoOf(archiveId, result.undo) });
  }, failed);
}

/**
 * Duplicate sounds and show a toast that offers Undo. select receives the
 * first copy's sound ID.
 */
function duplicateNow(archiveId: string, ids: number[], select: (soundId: number) => void): void {
  void duplicateSounds(archiveId, ids).then(result => {
    if (result.error !== undefined) {
      showToast(errorToast(result));
      return;
    }

    showToast({ text: addedToast(result.added), undo: undoOf(archiveId, result.undo) });

    const first = result.added[0];
    if (first) {
      select(first.soundId);
    }
  }, failed);
}

/**
 * Delete sounds that only the user added. When the delete would remove game
 * sounds or give them new IDs, pass its plan to ask instead.
 *
 * A sound that something still uses isn't deleted. A toast says what uses it.
 */
function removeOrAsk(archiveId: string, ids: number[], ask: (plan: DeletePlan) => void): void {
  void deletePlan(archiveId, ids).then(plan => {
    if (plan.game || plan.movedGame) {
      ask(plan);
      return;
    }

    if (plan.inUse) {
      showToast({ text: plan.inUse, error: true });
      return;
    }

    deleteNow(archiveId, ids);
  }, failed);
}

interface ActionOverlayProps {
  archiveId: string;
  shown: Shown;
  actions: SoundActions;
  onShowSound(soundId: number): void;
  onClose(): void;
}

/** Render the menu, popover or sheet that a sound action opened. */
function ActionOverlay({ archiveId, shown, actions, onShowSound, onClose }: ActionOverlayProps): ReactNode {
  if (shown.kind === "kinds") {
    const { row, at } = shown;
    const items: ContextMenuItem[] = [];
    for (const kind of shown.kinds) {
      items.push({ title: changeKindTitle(kind), run: () => changeKindTo(archiveId, row, kind) });
    }

    return <ContextMenu x={at.x} y={at.y} above={at.above} label="Convert" items={items} onClose={onClose} />;
  }

  if (shown.kind === "replaces") {
    const { row, at } = shown;
    const items: ContextMenuItem[] = [
      {
        title: replaceTitle("SEQ"),
        shortcut: shortcutText(commandSpec("sound.replace"), currentPlatform()),
        run: () => actions.replace(row),
      },
      { title: REPLACE_WAVES, run: () => actions.replaceWaves(row) },
    ];

    return <ContextMenu x={at.x} y={at.y} above={at.above} label="Replace" items={items} onClose={onClose} />;
  }

  if (shown.kind === "sheet") {
    const { ids } = shown;

    return (
      <DeleteSheet
        plan={shown.plan}
        onClose={onClose}
        onSilence={() => silenceNow(archiveId, ids)}
        onDelete={() => deleteNow(archiveId, ids)}
      />
    );
  }

  return <UsagesPopover anchor={shown.at} usages={shown.usages} onClose={onClose} onShow={onShowSound} />;
}

/** What useSoundActions gives the sound list. */
export interface ListSoundActions {
  actions: SoundActions;

  /**
   * Handle F2, Del, Ctrl+D, Ctrl+R and Shift+F12 on the focused list. Return
   * whether the list took the key.
   */
  onKeyDown(event: ReactKeyboardEvent, focused: SoundRow, selection: readonly TransferSound[]): boolean;
  renaming: Renaming | null;
  editName: SoundNameEditor;

  /**
   * The popover, menu or sheet that an action opened, like Find usages or the
   * delete sheet. null while none is open. The list renders it.
   */
  overlay: ReactNode;
}

/** Wire the sound commands to the visible list and its selection. */
export function useSoundActions(list: ActionList): ListSoundActions {
  // Callbacks run after later renders, like when a host call answers. They
  // read the latest render's list through this ref.
  const latest = useRef(list);
  latest.current = list;

  const id = list.archive.id;
  const [shown, setShown] = useState<Shown | null>(null);

  // A tab switch or a closed archive closes the open popover or sheet.
  useEffect(() => setShown(null), [id]);

  const { renaming, start, editName } = useRenaming(id, {
    focus: () => latest.current.focus(),
    undoOf: undo => undoOf(id, undo),
    failed,
  });

  const actions: SoundActions = {
    play: row => latest.current.play(row),
    canPlay: row => latest.current.canPlay(row),
    details: row => latest.current.openDetails(row),
    replace: row => openReplace(id, row.sound_id),
    replaceWaves: row => openReplaceWaves(id, row.sound_id, row.name),
    replaceChoice: (row, at) => setShown({ kind: "replaces", at, row }),
    exportSounds: sounds => openSoundExport({ archiveId: id, soundIds: sounds.map(sound => sound.soundId) }),
    copy(sounds) {
      if (!sounds.length) {
        return;
      }

      copySounds({ sourceId: id, sounds: [...sounds] }).then(
        () => showCopyToast(copiedMessage(sounds), "copied", accentKind(sounds)),
        failed,
      );
    },
    duplicate(sounds) {
      const ids = sounds.map(sound => sound.soundId);
      duplicateNow(id, ids, soundId => latest.current.show(soundId));
    },
    rename(row, where) {
      setShown(null);
      start(row.sound_id, row.name, where);
    },
    remove(sounds) {
      if (!sounds.length) {
        return;
      }

      const ids = sounds.map(sound => sound.soundId);
      removeOrAsk(id, ids, plan => setShown({ kind: "sheet", ids, plan }));
    },
    usages(row, at) {
      void soundUsages(id, row.sound_id).then(usages => setShown({ kind: "usages", at, usages }), failed);
    },
    changeKind(row, at, known) {
      const show = (found: KindChoices): void => {
        if (!found.kinds.length) {
          showToast({ text: noKindChange(soundLabel(row.sound_id, row.name)), error: true });
          return;
        }

        setShown({ kind: "kinds", at, row, kinds: found.kinds });
      };

      if (known) {
        show(known);
        return;
      }

      void soundKinds(id, row.sound_id).then(show, failed);
    },
    newSound: row => openNewSound(id, { like: row.sound_id }),
  };

  // The commands, menus and command mode act on this list while it shows.
  useLayoutEffect(() =>
    setListTarget({
      archiveId: id,
      actions,
      anchorOf: soundId => latest.current.anchorOf(soundId),
    }),
  );
  useEffect(() => reportCommandContext());

  // Details renames a sound and changes its type through this list's offer.
  // Details also shows the rename field that this list publishes. The offer
  // calls the latest render's actions through this ref.
  const latestActions = useRef(actions);
  latestActions.current = actions;

  useEffect(
    () =>
      offerActions(id, {
        rename: row => latestActions.current.rename(row, "details"),
        changeKind: (row, at, known) => latestActions.current.changeKind(row, at, known),
      }),
    [id],
  );
  useEffect(() => publishRename(id, renaming && { renaming, edit: editName }), [id, renaming]);
  useEffect(() => () => publishRename(id, null), [id]);

  function onKeyDown(event: ReactKeyboardEvent, focused: SoundRow, selection: readonly TransferSound[]): boolean {
    if (event.repeat) {
      return false;
    }

    const platform = currentPlatform();
    const command =
      commandForKey(event, "localKeys", platform, SOUND_KEYS) ?? commandForKey(event, "keys", platform, SOUND_KEYS);
    switch (command?.id) {
      case "sound.rename":
        actions.rename(focused);
        break;
      case "sound.delete":
        actions.remove(selection);
        break;
      case "sound.duplicate":
        actions.duplicate(selection);
        break;
      case "sound.replace":
        actions.replace(focused);
        break;
      case "sound.findUsages":
        actions.usages(focused, latest.current.anchorOf(focused.sound_id));
        break;
      default:
        return false;
    }

    return true;
  }

  const close = (): void => {
    setShown(null);
    latest.current.focus();
  };

  let overlay: ReactNode = null;
  if (shown) {
    overlay = (
      <ActionOverlay
        archiveId={id}
        shown={shown}
        actions={actions}
        onShowSound={soundId => latest.current.show(soundId)}
        onClose={close}
      />
    );
  }

  return { actions, onKeyDown, renaming, editName, overlay };
}
