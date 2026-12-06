import { useEffect, useRef, useState } from "react";
import type { UndoPoint } from "../../../shared/listEdits";
import { showToast } from "../../ui/notify/Toasts";
import { renamedToast } from "./actionWords";
import { checkSoundName, renameSound } from "./soundActionsHost";
import type { RenamePlace, Renaming, SoundNameEditor } from "./soundActionTypes";

// Wait this many milliseconds after typing before checking the name.
const CHECK_DELAY_MS = 120;

/** List callbacks for completing a rename or reporting its failure. */
interface RenamingOptions {
  /** Return keyboard focus to the list when renaming ends. */
  focus(): void;

  /** Return the toast's Undo, or undefined when the edit can't be undone. */
  undoOf(undo: UndoPoint): (() => void) | undefined;
  failed(reason: unknown): void;
}

/** A sound list's rename in progress and the calls that drive its field. */
interface ListRenaming {
  renaming: Renaming | null;
  start(soundId: number, name: string, where?: RenamePlace): void;
  editName: SoundNameEditor;
}

/**
 * Track the rename in progress in an archive's sound list.
 *
 * start() opens the field on a sound's name, in the list or in Details'
 * title. editName has the field's calls: the host checks the name while it's
 * typed, and commit() renames the sound as one edit with an Undo toast. A tab
 * switch or a closed archive ends the rename.
 */
export function useRenaming(id: string, options: RenamingOptions): ListRenaming {
  // The host answers after later renders. The handlers then read the latest
  // render's options and rename through these refs.
  const latest = useRef(options);
  latest.current = options;

  const [renaming, setRenaming] = useState<Renaming | null>(null);
  const renamingRef = useRef(renaming);
  renamingRef.current = renaming;
  const checkTimer = useRef(0);

  // True while the host renames the sound. Enter commits the name, and the
  // field then loses focus and commits again. The flag stops the second rename.
  const committing = useRef(false);

  useEffect(() => {
    return () => window.clearTimeout(checkTimer.current);
  }, []);

  useEffect(() => {
    setRenaming(null);
  }, [id]);

  function start(soundId: number, name: string, where: RenamePlace = "list"): void {
    window.clearTimeout(checkTimer.current);
    setRenaming({ soundId, original: name, value: name, error: null, where });
  }

  const editName: SoundNameEditor = {
    change(value: string): void {
      const current = renamingRef.current;
      if (!current) {
        return;
      }

      setRenaming({ ...current, value, error: null });
      window.clearTimeout(checkTimer.current);
      if (value === current.original) {
        return;
      }

      checkTimer.current = window.setTimeout(() => {
        void checkSoundName(id, current.soundId, value).then(
          ({ error }) => {
            setRenaming(now => {
              // The answer is stale once the field holds another name.
              if (!now || now.soundId !== current.soundId || now.value !== value) {
                return now;
              }

              return { ...now, error };
            });
          },
          () => {},
        );
      }, CHECK_DELAY_MS);
    },

    commit(): void {
      const current = renamingRef.current;
      if (!current || committing.current) {
        return;
      }

      window.clearTimeout(checkTimer.current);
      if (current.value === current.original) {
        editName.cancel();
        return;
      }

      committing.current = true;
      void renameSound(id, current.soundId, current.value)
        .finally(() => {
          committing.current = false;
        })
        .then(
          result => {
            if (renamingRef.current?.soundId !== current.soundId) {
              return;
            }

            if (result.error !== undefined) {
              setRenaming(now => now && { ...now, error: result.error });
              return;
            }

            setRenaming(null);
            latest.current.focus();
            showToast({ text: renamedToast(result), undo: latest.current.undoOf(result.undo) });
          },
          reason => latest.current.failed(reason),
        );
    },

    cancel(): void {
      if (committing.current) {
        return;
      }

      window.clearTimeout(checkTimer.current);
      setRenaming(null);
      latest.current.focus();
    },
  };

  return { renaming, start, editName };
}
