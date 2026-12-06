// New sound: the sheet that adds streams, wave sounds and sequences from
// files. The File menu, the sound list's right-click menu and the command box
// open it through openNewSound(). Files dropped on the window come through
// addDroppedFiles().

import { useContext, useEffect, useState, useSyncExternalStore } from "react";
import type { ArchiveDocument, SoundRow } from "../../../shared/archives";
import { getArchiveState, getSoundRow, onArchiveStateChange } from "../../core/workspace/archiveHost";
import { RevealSoundContext } from "../../core/workspace/revealSound";
import { selectedSounds } from "../../core/workspace/soundSelection";
import { errorToast, showToast } from "../../ui/notify/Toasts";
import { goneText } from "./createWords";
import { addedText, extensionOf, type SoundExtensions } from "./droppedSounds";
import { type NewSoundRequestShown, NewSoundSheet } from "./NewSoundSheet";
import { type AddedSound, creatingHost, type NewSoundKind } from "./newSoundModel";

export type { NewSoundKind } from "./newSoundModel";

let current: NewSoundRequestShown | null = null;
let nonce = 0;
const listeners = new Set<() => void>();

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function show(request: NewSoundRequestShown | null) {
  current = request;
  for (const listener of listeners) {
    listener();
  }
}

/**
 * The New sound sheet that openNewSound() opened, or nothing. It also opens the
 * sheet for File > New sound. App mounts it once.
 */
export function NewSoundSheetHost() {
  const request = useSyncExternalStore(subscribe, () => current);
  const reveal = useContext(RevealSoundContext);
  const archive = useArchive(request?.sessionId ?? null);

  // File > New sound... for the active tab, set up like its selected sound.
  useEffect(
    () =>
      creatingHost.onNewSoundRequested(({ id }) => {
        if (id !== null) {
          openNewSound(id, { like: selectedSounds(id)[0]?.soundId });
        }
      }),
    [],
  );

  // Close the sheet when the archive's tab closes or moves to another window.
  // archive is null then. undefined means the archives are still loading.
  const gone = request !== null && archive === null;
  useEffect(() => {
    if (gone) {
      show(null);
    }
  }, [gone]);
  if (!request || !archive) {
    return null;
  }

  const close = () => {
    if (current === request) {
      show(null);
    }
  };
  return (
    <NewSoundSheet
      key={request.nonce}
      request={request}
      archive={archive}
      onClose={close}
      onAdded={added => {
        close();
        toastAdded(request.sessionId, [added], added.editRevision, reveal);
      }}
      onAddedMany={added => {
        close();
        toastAdded(request.sessionId, added.sounds, added.editRevision, reveal);
      }}
    />
  );
}

/**
 * Opens the New sound sheet for an archive.
 *
 * kind picks the sheet's Type when the archive takes that kind. like is the
 * ID of the sound to set the new one up like. path is the file to add. Pass
 * paths instead for several files. They open in the batch form.
 */
export function openNewSound(
  sessionId: string,
  options: {
    kind?: NewSoundKind;
    like?: number;
    path?: string;
    paths?: readonly string[];
  } = {},
): void {
  show({ sessionId, ...options, nonce: ++nonce });
}

/**
 * Adds files dropped on the window to an archive and opens the drop's other
 * files as archives.
 *
 * sounds holds the dropped files whose extensions the archive takes as sounds.
 * A single file opens the sheet's form for one sound. Several files open the
 * batch form.
 */
export function addDroppedFiles(
  sessionId: string,
  sounds: readonly string[],
  others: readonly string[],
  extensions: SoundExtensions,
): void {
  if (others.length > 0) {
    creatingHost.openDropped([...others]).catch((reason: unknown) => showToast(errorToast(reason)));
  }
  const [only] = sounds;
  if (only !== undefined && sounds.length === 1) {
    openNewSound(sessionId, {
      kind: extensions[extensionOf(only)],
      path: only,
    });
  } else if (sounds.length > 1) {
    openNewSound(sessionId, { paths: sounds });
  }
}

/**
 * Show a toast naming one added sound or a batch's count and ID range. The
 * toast offers Undo. When reveal is provided, its Show button reveals the
 * first added sound in the list.
 */
function toastAdded(
  sessionId: string,
  sounds: readonly AddedSound[],
  revision: number,
  reveal: ((id: string, sound: SoundRow) => void) | null,
) {
  const [first] = sounds;
  if (!first) {
    return;
  }

  showToast({
    text: addedText(sounds),
    undo: () => {
      void creatingHost.undo(sessionId, revision).then(
        result => {
          if (result.error) {
            showToast(errorToast(result));
          }
        },
        (reason: unknown) => showToast(errorToast(reason)),
      );
    },
    action: reveal
      ? {
          label: "Show",
          run: () => {
            void getSoundRow(sessionId, first.soundId).then(
              row => {
                if (row) {
                  reveal(sessionId, row);
                } else {
                  showToast({ text: goneText(first.soundId, first.name), error: true });
                }
              },
              (reason: unknown) => showToast(errorToast(reason)),
            );
          },
        }
      : undefined,
  });
}

/**
 * The archive with this id in this window. The result is null once the
 * archive's tab closes or moves to another window. It is undefined while the
 * archives are still loading.
 */
function useArchive(id: string | null): ArchiveDocument | null | undefined {
  const [documents, setDocuments] = useState<readonly ArchiveDocument[] | null>(null);
  const wanted = id !== null;
  useEffect(() => {
    if (!wanted) {
      return;
    }

    let live = true;
    void getArchiveState().then(
      state => {
        if (live) {
          setDocuments(state.documents);
        }
      },
      () => {},
    );
    const stop = onArchiveStateChange(state => setDocuments(state.documents));
    return () => {
      live = false;
      stop();
      setDocuments(null);
    };
  }, [wanted]);
  if (id === null) {
    return null;
  }

  if (documents === null) {
    return undefined;
  }

  return documents.find(document => document.id === id) ?? null;
}
