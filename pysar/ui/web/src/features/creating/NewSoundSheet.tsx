// The New sound sheet: one form for the new sound's type, file and name, and
// for the sound to copy settings from. For a stream file it also asks for the
// encoding and where the file goes. Several dropped files show the batch form
// instead. The sheet is built from the shared sheet kit. Nothing changes
// before Add sound. The host adds the sounds as one edit, and the toast offers
// Undo.

import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import type { ArchiveDocument } from "../../../shared/archives";
import { closePageMenus } from "../../core/menuState";
import { onArchiveChange } from "../../core/workspace/archiveHost";
import { selectedSounds } from "../../core/workspace/soundSelection";
import { type InlineError, useInlineError } from "../../ui/notify/ErrorDetails";
import { PlatformBadge } from "../../ui/PlatformBadge";
import kit from "../../ui/sheet/Sheet.module.css";
import { Problem } from "../../ui/sheet/SheetProblem";
import { BatchForm } from "./BatchForm";
import { START_FAILED } from "./createWords";
import { Form } from "./NewSoundForm";
import {
  creatingHost,
  kindOfPath,
  type NewSoundKind,
  type NewSoundKinds,
  type NewSoundResult,
  type NewSoundsResult,
  refusal,
  startingKind,
} from "./newSoundModel";

/**
 * A request to open the New sound sheet: the archive and the options that
 * openNewSound got. Each request has a new nonce, so the sheet starts afresh.
 */
export interface NewSoundRequestShown {
  sessionId: string;
  kind?: NewSoundKind;
  like?: number;
  path?: string;

  /** Dropped files to add together through the batch form. */
  paths?: readonly string[];
  nonce: number;
}

export type Added = Extract<NewSoundResult, { soundId: number }>;
type AddedMany = Extract<NewSoundsResult, { sounds: unknown }>;

/**
 * The New sound sheet for one request. onAdded gets the sound that the host
 * added. onAddedMany gets the sounds of a batch.
 */
export function NewSoundSheet({
  request,
  archive,
  onClose,
  onAdded,
  onAddedMany,
}: {
  request: NewSoundRequestShown;
  archive: ArchiveDocument;
  onClose(): void;
  onAdded(added: Added): void;
  onAddedMany(added: AddedMany): void;
}) {
  const { sessionId } = request;
  const [kinds, setKinds] = useState<NewSoundKinds | null>(null);
  const [kind, setKind] = useState<NewSoundKind | null>(null);

  // The file that a form handed on to the form of another type.
  const [handedOn, setHandedOn] = useState<string | null>(null);
  const [failed, setFailed] = useInlineError();
  const [adding, setAdding] = useState(false);
  const layer = useRef<HTMLDialogElement>(null);
  const sheet = useRef<HTMLElement>(null);
  const id = useId();

  // Whether the first load of the kinds has picked the kind to start with.
  // Later loads only refresh the next ID.
  const decided = useRef(false);
  const batch = request.paths !== undefined && request.paths.length > 1;

  useLayoutEffect(() => {
    closePageMenus();
    const element = layer.current;
    if (element && !element.open) {
      element.showModal();
    }
    sheet.current?.focus();
  }, []);

  useEffect(() => {
    let live = true;
    const load = () =>
      creatingHost.kinds(sessionId).then(
        found => {
          if (!live) {
            return;
          }

          setKinds(found);
          if (decided.current || batch) {
            return;
          }

          decided.current = true;
          const given = request.kind ?? kindOfPath(request.path);
          const selected = selectedSounds(sessionId)[0]?.soundType ?? null;
          setKind(startingKind(found, given, selected));
        },
        (reason: unknown) => {
          if (live) {
            setFailed(reason);
          }
        },
      );
    void load();

    // Other edits change the next ID. Load the kinds again after each one.
    const stop = onArchiveChange(change => {
      if (change.id === sessionId) {
        void load();
      }
    });
    return () => {
      live = false;
      stop();
    };
  }, [sessionId, request.kind, request.path, batch]);

  function cancel() {
    if (!adding) {
      onClose();
    }
  }

  const refused = kinds && !batch ? refusal(kinds) : null;
  return (
    <dialog
      ref={layer}
      className={kit.layer}
      aria-labelledby={`${id}-title`}
      onCancel={event => {
        event.preventDefault();
        cancel();
      }}
      onClose={cancel}
    >
      <div className={kit.scrim} onClick={cancel} />
      <section
        ref={sheet}
        className={kit.sheet}
        tabIndex={-1}
        data-phase={adding ? "running" : "ready"}
        aria-busy={adding || kinds === null || undefined}
      >
        <header className={kit.header}>
          <h2 id={`${id}-title`} className={kit.title}>
            {batch ? "New sounds" : "New sound"}
          </h2>
          <p className={kit.route}>
            <span>Into</span>
            <span className={kit.place}>
              <span className={kit.placeName}>{archive.title}</span>
              <PlatformBadge platform={archive.platform} family={archive.family} />
            </span>
          </p>
        </header>
        {failed ? (
          <Stopped title={START_FAILED} problem={failed} tone="error" onClose={onClose} />
        ) : refused ? (
          <Stopped title={null} problem={{ message: refused }} tone="blocked" onClose={onClose} />
        ) : batch ? (
          kinds && (
            <BatchForm
              id={id}
              sessionId={sessionId}
              paths={request.paths!}
              next={kinds}
              adding={adding}
              setAdding={setAdding}
              onCancel={cancel}
              onAdded={onAddedMany}
            />
          )
        ) : kind && kinds ? (
          <Form
            key={kind}
            id={id}
            request={handedOn ? { ...request, path: handedOn } : request}
            kind={kind}
            next={kinds}
            adding={adding}
            setAdding={setAdding}
            onKind={(picked, path) => {
              setHandedOn(path ?? null);
              setKind(picked);
            }}
            onCancel={cancel}
            onAdded={onAdded}
          />
        ) : (
          <Waiting onCancel={cancel} />
        )}
      </section>
    </dialog>
  );
}

/**
 * A problem in the form's place, with Close as the only way on. It shows when
 * the kinds failed to load or when the archive takes no new sound at all.
 */
function Stopped({
  title,
  problem,
  tone,
  onClose,
}: {
  title: string | null;
  problem: InlineError;
  tone: "error" | "blocked";
  onClose(): void;
}) {
  return (
    <>
      <div className={kit.body}>
        <Problem title={title} message={problem.message} details={problem.details} tone={tone} />
      </div>
      <footer className={kit.footer}>
        <div className={kit.actions}>
          <button type="button" className={kit.primary} onClick={onClose}>
            Close
          </button>
        </div>
      </footer>
    </>
  );
}

/** The footer alone while the host says which kinds the archive takes. */
function Waiting({ onCancel }: { onCancel(): void }) {
  return (
    <footer className={kit.footer}>
      <div className={kit.actions}>
        <button type="button" className={kit.button} onClick={onCancel}>
          Cancel
        </button>
      </div>
    </footer>
  );
}
