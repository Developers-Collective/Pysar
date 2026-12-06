// Add a standalone sound file to an open archive through the archive's New
// sound sheet. When several archives are open, ask for the destination first.
// openAddToArchive() starts the flow.

import { type ReactElement, useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import type { ArchiveDocument } from "../../../shared/archives";
import { closePageMenus } from "../../core/menuState";
import { getArchiveState, onArchiveStateChange, selectArchive } from "../../core/workspace/archiveHost";
import { errorToast, showToast } from "../../ui/notify/Toasts";
import { PlatformBadge } from "../../ui/PlatformBadge";
import { badgeFamily } from "../../ui/platformBadgeModel";
import kit from "../../ui/sheet/Sheet.module.css";
import { openNewSound } from "../creating/newSound";
import styles from "./AddToArchive.module.css";
import { singleFilesHost } from "./singleFilesHost";
import { addTargets } from "./singleFilesModel";
import { addTitle, ENCODED_ANEW, NO_ARCHIVE_OPEN } from "./singleFileWords";

interface AddRequest {
  fileId: string;

  /** Tells apart two requests for the same file. */
  nonce: number;
}

let current: AddRequest | null = null;
let nonce = 0;
const listeners = new Set<() => void>();

function subscribe(listener: () => void): () => void {
  listeners.add(listener);

  return () => {
    listeners.delete(listener);
  };
}

function show(request: AddRequest | null): void {
  current = request;
  for (const listener of listeners) {
    listener();
  }
}

/** Start Add to archive for the standalone sound file in a tab. */
export function openAddToArchive(fileId: string): void {
  show({ fileId, nonce: ++nonce });
}

/**
 * Run Add to archive in this window. With one archive open, the file goes to
 * that archive at once. With several, a sheet asks which archive gets the
 * file. Mount it once per window.
 */
export function AddToArchiveHost(): ReactElement | null {
  const request = useSyncExternalStore(subscribe, () => current);
  const documents = useDocuments(request !== null);

  // The File menu's Add to archive acts on the active tab.
  useEffect(() => {
    return singleFilesHost.onAddToArchiveRequested(({ id }) => {
      if (id !== null) {
        openAddToArchive(id);
      }
    });
  }, []);

  const file = request && documents?.find(each => each.id === request.fileId);
  const targets = documents ? addTargets(documents) : [];
  const only = targets.length === 1 ? targets[0]?.id : undefined;

  // With one archive or none, there is nothing to choose. One archive gets
  // the file at once. With none, an error toast shows.
  useEffect(() => {
    if (!request || !documents) {
      return;
    }

    if (!file) {
      show(null);
      return;
    }

    if (only) {
      show(null);
      void add(request.fileId, only);
      return;
    }

    if (!targets.length) {
      show(null);
      showToast({ text: NO_ARCHIVE_OPEN, error: true });
    }
  }, [request, documents, file, only, targets.length]);

  if (!request || !file || targets.length < 2) {
    return null;
  }

  const close = (): void => {
    if (current === request) {
      show(null);
    }
  };

  const choose = (targetId: string): void => {
    close();
    void add(request.fileId, targetId);
  };

  return <ChooseArchive key={request.nonce} file={file} targets={targets} onChoose={choose} onClose={close} />;
}

/** Open the target tab's New sound sheet with the chosen file. */
async function add(fileId: string, targetId: string): Promise<void> {
  try {
    const found = await singleFilesHost.fileToAdd(fileId);
    if (found.error !== undefined) {
      showToast(errorToast(found));
      return;
    }

    await selectArchive(targetId);
    openNewSound(targetId, { kind: found.kind, path: found.path });
  } catch (reason) {
    showToast(errorToast(reason));
  }
}

interface ChooseArchiveProps {
  file: ArchiveDocument;
  targets: ArchiveDocument[];
  onChoose(id: string): void;
  onClose(): void;
}

// The sheet that asks which open archive gets the file.
function ChooseArchive({ file, targets, onChoose, onClose }: ChooseArchiveProps): ReactElement {
  const layer = useRef<HTMLDialogElement>(null);
  const first = useRef<HTMLButtonElement>(null);
  const id = useId();

  useLayoutEffect(() => {
    closePageMenus();

    const element = layer.current;
    if (element && !element.open) {
      element.showModal();
    }

    first.current?.focus();
  }, []);

  return (
    <dialog
      ref={layer}
      className={kit.layer}
      aria-labelledby={`${id}-title`}
      onCancel={event => {
        event.preventDefault();
        onClose();
      }}
      onClose={onClose}
    >
      <div className={kit.scrim} onClick={onClose} />
      <section className={kit.sheet} tabIndex={-1}>
        <header className={kit.header}>
          <h2 id={`${id}-title`} className={kit.title}>
            {addTitle(file.title)}
          </h2>
        </header>
        <div className={kit.body}>
          <ul className={styles.archives} aria-label="Open archives">
            {targets.map((target, index) => (
              <li key={target.id}>
                <button
                  ref={index === 0 ? first : undefined}
                  type="button"
                  className={styles.archive}
                  onClick={() => onChoose(target.id)}
                >
                  <PlatformBadge platform={target.platform} family={badgeFamily(target)} />
                  <span className={styles.name}>{target.title}</span>
                  {target.platform === file.platform && <span className={styles.same}>Same console</span>}
                </button>
              </li>
            ))}
          </ul>
        </div>
        <footer className={kit.footer}>
          <p className={kit.note}>{ENCODED_ANEW}</p>
          <div className={kit.actions}>
            <button type="button" className={kit.button} onClick={onClose}>
              Cancel
            </button>
          </div>
        </footer>
      </section>
    </dialog>
  );
}

/**
 * Return this window's tabs while wanted is true. The result is null until
 * the host answers, and whenever wanted is false.
 */
function useDocuments(wanted: boolean): readonly ArchiveDocument[] | null {
  const [documents, setDocuments] = useState<readonly ArchiveDocument[] | null>(null);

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

  return documents;
}
