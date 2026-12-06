import { type ReactNode, useRef, useState } from "react";
import type { SoundRow } from "../../../shared/archives";
import type { TransferSound } from "../../../shared/pasting";
import { commandSpec, currentPlatform, shortcutText, TABLE } from "../../core/commands/commandTable";
import { ContextMenu, type ContextMenuItem } from "../../ui/menus/ContextMenu";
import type { Anchor } from "../../ui/menus/menuModel";
import { soundMenuTitle } from "../soundActions/actionWords";
import { targets } from "../soundActions/commandContext";
import { type SoundMenuState, soundMenuState } from "../soundActions/soundActionsHost";
import type { SoundActions } from "../soundActions/soundActionTypes";
import { hasDetails } from "../soundList/SoundListRow";

/**
 * The row the menu opened on and the selection it acts on. The selection
 * includes the row.
 */
interface MenuFor {
  at: Anchor;
  focused: SoundRow;
  selection: readonly TransferSound[];
  state: SoundMenuState | null;

  /**
   * The element that had the keyboard before the menu opened, like the list.
   * That element gets the keyboard back when the menu closes.
   */
  returnTo: HTMLElement | null;
}

/**
 * Open the menu at a point for a row and its selection. The selection includes
 * the row.
 */
export type OpenSoundMenu = (at: Anchor, focused: SoundRow, selection: readonly TransferSound[]) => void;

/**
 * The sound list's right-click menu, also opened with Shift+F10 and the menu
 * key. The hook returns open() and the menu to render. open() first asks the
 * host what the first sound can become. Then it shows the menu at a point for
 * a row and the selection. The command table supplies the items and their order
 * through its soundMenu group. It also supplies labels and shortcuts.
 *
 * After Play and Details, one sound's menu lists the verbs of its kind and
 * then what every sound has. Open in the sequence editor shows only for a
 * sequence, and Convert only where the archive can change it.
 */
export function useSoundMenu(archiveId: string, actions: SoundActions): [OpenSoundMenu, ReactNode] {
  const [shown, setShown] = useState<MenuFor | null>(null);
  const request = useRef(0);

  function open(at: Anchor, focused: SoundRow, selection: readonly TransferSound[]) {
    const asked = ++request.current;
    const returnTo = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const ids = selection.length ? selection.map(sound => sound.soundId) : [focused.sound_id];
    const show = (state: SoundMenuState | null) => {
      if (asked === request.current) {
        setShown({ at, focused, selection, state, returnTo });
      }
    };

    // Without the host's answer the menu still opens.
    void soundMenuState(archiveId, ids).then(show, () => show(null));
  }

  const several = (shown?.selection.length ?? 0) > 1;
  const menu = shown && (
    <ContextMenu
      x={shown.at.x}
      y={shown.at.y}
      above={shown.at.above}
      label={several ? "Sounds" : "Sound"}
      items={menuItems(shown, actions)}
      onClose={() => {
        request.current++;
        setShown(null);

        // The menu leaves the page without closing its dialog. Closing the
        // dialog would hand the keyboard back even when the picked action took
        // it. After the unmount the keyboard goes back only if nothing has it.
        // Rename takes it for the name field.
        const back = shown.returnTo;
        window.setTimeout(() => {
          const lost = !document.activeElement || document.activeElement === document.body;
          if (lost && back?.isConnected) {
            back.focus({ preventScroll: true });
          }
        });
      }}
    />
  );
  return [open, menu];
}

/** Check whether this window can open the sound in the sequence editor. */
const opensInEditor = (sound: SoundRow): boolean => sound.sound_type === "SEQ" && Boolean(targets?.openSequence);

function menuItems({ at, focused, selection, state }: MenuFor, actions: SoundActions): ContextMenuItem[] {
  const platform = currentPlatform();
  const sounds = selection.length
    ? selection
    : [
        {
          soundId: focused.sound_id,
          name: focused.name,
          soundType: focused.sound_type,
        },
      ];

  // What each item does here, and how it differs from the plain command.
  const items: Record<string, Omit<Exclude<ContextMenuItem, { separator: true }>, "title" | "shortcut">> = {
    "sound.play": { enabled: actions.canPlay(focused), run: () => actions.play(focused) },
    "sound.details": { enabled: hasDetails(focused), run: () => actions.details(focused) },
    "sound.openEditor": { run: () => targets?.openSequence?.(focused) },
    "sound.replace": { run: () => actions.replace(focused) },
    "sound.replaceWaves": { run: () => actions.replaceWaves(focused) },
    "sound.changeKind": { run: () => actions.changeKind(focused, at, state ? { kinds: state.kinds } : undefined) },
    "file.exportSounds": { run: () => actions.exportSounds(sounds) },
    "edit.copy": { run: () => actions.copy(sounds) },
    "sound.duplicate": { run: () => actions.duplicate(sounds) },
    "sound.rename": { run: () => actions.rename(focused) },
    "sound.delete": { run: () => actions.remove(sounds) },
    "sound.findUsages": { run: () => actions.usages(focused, at) },
    "file.newSound": { run: () => actions.newSound(focused) },
  };

  // An archive that can't change a sound's type has no item for it. Without
  // the host's answer the item shows and says so when picked.
  const ids = (sounds.length > 1 ? TABLE.soundMenu.several : TABLE.soundMenu.one)
    .filter(id => id !== "sound.openEditor" || opensInEditor(focused))
    .filter(id => id !== "sound.replaceWaves" || focused.sound_type === "SEQ")
    .filter(id => id !== "sound.changeKind" || !state || state.kinds.length > 0);

  return ids.map((id): ContextMenuItem => {
    if (id === "-") {
      return { separator: true };
    }

    const item = items[id];
    if (!item) {
      throw new Error(`the sound menu has no action for ${JSON.stringify(id)} (shared/commands.json)`);
    }

    return {
      ...item,
      title: soundMenuTitle(id, sounds.length, focused.sound_type),
      shortcut: shortcutText(commandSpec(id), platform),
    };
  });
}
