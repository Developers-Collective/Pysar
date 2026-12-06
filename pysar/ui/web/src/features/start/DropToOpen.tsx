import { type ReactElement, useEffect, useLayoutEffect, useMemo, useState } from "react";
import type { ArchiveState } from "../../../shared/archives";
import { type FilePoint, useDraggedFileNames, useFileDrop, useLooseFileDrag } from "../../core/drops/fileDrops";
import { getArchiveState, onArchiveChange, onArchiveStateChange } from "../../core/workspace/archiveHost";
import { dropText, type SoundExtensions } from "../creating/droppedSounds";
import { addDroppedFiles } from "../creating/newSound";
import { creatingHost } from "../creating/newSoundModel";
import styles from "./DropToOpen.module.css";
import { onSoundDragOutEnd, onSoundDragOutMove } from "./startHost";

/**
 * Show what dropping the dragged files does in an overlay on the workspace.
 *
 * The overlay shows while files are dragged where no other target accepts
 * them. With an archive open, the window adds the drop's sound files to the
 * archive and opens the other files as archives. When the drop holds no
 * sound files or no archive is open, gui_lib opens all the files.
 *
 * The overlay stays hidden while sounds are dragged out to a file manager.
 */
export function DropToOpen(): ReactElement {
  const loose = useLooseFileDrag();
  const names = useDraggedFileNames();
  const active = useActiveArchive();
  const extensions = useSoundExtensions(active?.id ?? null);
  const [draggingOut, setDraggingOut] = useState(false);
  const accepted = useMemo(() => Object.keys(extensions ?? {}), [extensions]);

  const onDrop = (sounds: string[], _point: FilePoint, others: string[]): void => {
    if (active && extensions) {
      addDroppedFiles(active.id, sounds, others, extensions);
    }
  };

  const drop = useFileDrop<HTMLElement>(onDrop, { extensions: accepted, disabled: !active || !extensions });
  const { ref } = drop;

  // The whole page takes the drop.
  useLayoutEffect(() => {
    ref(document.documentElement);

    return () => ref(null);
  }, [ref]);

  useEffect(() => {
    const moved = onSoundDragOutMove(() => setDraggingOut(true));
    const ended = onSoundDragOutEnd(() => setDraggingOut(false));

    return () => {
      moved();
      ended();
    };
  }, []);

  const shown = (loose || drop.over) && !draggingOut;
  const text = drop.over && active && extensions ? dropText(names, extensions, active.title) : "Drop to open";

  return (
    <div className={styles.overlay} data-shown={shown} aria-hidden="true">
      <span className={styles.label}>{text}</span>
    </div>
  );
}

interface ActiveArchive {
  id: string;
  title: string;
}

/** Return this window's active archive. Null on the start page. */
function useActiveArchive(): ActiveArchive | null {
  const [active, setActive] = useState<ActiveArchive | null>(null);

  useEffect(() => {
    let live = true;
    const take = (state: ArchiveState): void => {
      const shown = state.documents.find(each => each.id === state.activeId);
      setActive(previous => {
        if (!shown) {
          return null;
        }

        // Returning the previous object skips a render while nothing changed.
        if (previous?.id === shown.id && previous.title === shown.title) {
          return previous;
        }

        return { id: shown.id, title: shown.title };
      });
    };

    void getArchiveState().then(
      state => {
        if (live) {
          take(state);
        }
      },
      () => {},
    );

    const stop = onArchiveStateChange(take);

    return () => {
      live = false;
      stop();
    };
  }, []);

  return active;
}

/**
 * Return the file extensions that an archive accepts as sounds.
 *
 * The result is null until the host answers and when the host can't say. The
 * extensions load again after each change to the archive. An edit like adding
 * the first bank can change them.
 */
function useSoundExtensions(id: string | null): SoundExtensions | null {
  const [found, setFound] = useState<{ id: string; extensions: SoundExtensions } | null>(null);

  useEffect(() => {
    if (id === null) {
      return;
    }

    let live = true;
    const load = (): void => {
      void creatingHost.kinds(id).then(
        kinds => {
          if (live) {
            setFound({ id, extensions: kinds.extensions });
          }
        },
        () => {
          if (live) {
            setFound(null);
          }
        },
      );
    };

    load();
    const stop = onArchiveChange(change => {
      if (change.id === id) {
        load();
      }
    });

    return () => {
      live = false;
      stop();
    };
  }, [id]);

  return found?.id === id ? found.extensions : null;
}
