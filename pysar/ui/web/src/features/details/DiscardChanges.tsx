// Revert a sound to its last saved state as one undoable edit. The Details
// header marks saved-state differences when there are no pending field edits.
// Confirmation names other sounds that share the reverted data, such as a
// stream file.

import { type KeyboardEvent, type ReactNode, useEffect, useRef, useState } from "react";
import type { ArchiveDocument } from "../../../shared/archives";
import type { SoundChanges } from "../../../shared/changes";
import { keysOf } from "../../core/commands/commandTable";
import { useMounted } from "../../core/useMounted";
import { breakable } from "../../ui/details/InspectorParts";
import { DiscardIcon } from "../../ui/icons";
import { ErrorDetails, useInlineError } from "../../ui/notify/ErrorDetails";
import type { SoundPlayer } from "../player/SoundPlayer";
import styles from "./DiscardChanges.module.css";
import { discardSoundChanges, getSoundChanges } from "./detailsHost";
import { alsoReverts, discardedNote, discardHint, discardLabel, discardQuestion, sharedChanges } from "./detailsWords";
import { ARCHIVE_CLOSED } from "./fieldWords";

// How long to wait after an edit before asking for the sound's changes, in ms.
// A burst of edits asks once. useSoundDetails waits the same.
const SETTLE_MS = 80;

/** The sound that Discard changes reverts, and the player that replays it. */
export interface DiscardTarget {
  archive: ArchiveDocument;
  soundId: number;
  name: string;
  player: SoundPlayer;
}

// The archive's edit revision right after each discard, keyed by archive and
// sound. The note that says the changes were discarded stays until the archive
// changes again. This map lives outside React so the note survives a remount
// of the inspector (the sequence inspector remounts after every edit).
const discarded = new Map<string, number>();

/**
 * Return the parts of Discard changes for a sound's inspector header. actions
 * holds the Changed mark and its button. notice holds the question, the error
 * or the result line that goes below the header.
 *
 * Both are null without a target or while suspended. Pass suspended while the
 * sound's fields have changes to apply. Reset and Apply then take the place
 * of the button.
 */
export function useDiscardChanges(
  target: DiscardTarget | undefined,
  suspended: boolean,
): { actions: ReactNode; notice: ReactNode } {
  const archiveId = target?.archive.id ?? null;
  const soundId = target?.soundId ?? null;
  const revision = target?.archive.editRevision ?? null;
  const dirty = target?.archive.dirty ?? false;
  const [changes, setChanges] = useState<SoundChanges | null>(null);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setError] = useInlineError();
  const error = failure?.message ?? "";
  const mounted = useMounted();
  const pending = useRef(false);
  const button = useRef<HTMLButtonElement>(null);

  // Refetch after every edit and save. Undo and redo count as edits.
  useEffect(() => {
    if (archiveId === null || soundId === null) {
      return;
    }

    let current = true;
    const timer = window.setTimeout(() => {
      getSoundChanges(archiveId, soundId)
        .then(found => {
          if (current) {
            setChanges(found);
          }
        })
        .catch(() => {
          if (current) {
            setChanges(null);
          }
        });
    }, SETTLE_MS);
    return () => {
      current = false;
      window.clearTimeout(timer);
    };
  }, [archiveId, soundId, revision, dirty]);

  // The confirmation is stale once the sound or archive changes.
  useEffect(() => {
    setAsking(false);
    setError("");
  }, [archiveId, soundId, revision]);
  useEffect(() => {
    if (suspended) {
      setAsking(false);
    }
  }, [suspended]);

  if (!target || suspended) {
    return { actions: null, notice: null };
  }

  const { archive, name } = target;

  // Ignore answers about an older archive state.
  const known =
    changes &&
    changes.soundId === target.soundId &&
    changes.editRevision === archive.editRevision &&
    changes.dirty === archive.dirty
      ? changes
      : null;
  const offered = Boolean(known?.changed && !known.unknown);
  const done = discarded.get(`${archive.id}/${target.soundId}`) === archive.editRevision;

  function cancel(refocus: boolean) {
    setAsking(false);
    setError("");
    if (refocus) {
      requestAnimationFrame(() => button.current?.focus());
    }
  }

  async function discard() {
    if (!target || !known || pending.current) {
      return;
    }

    const { archive, soundId, player } = target;
    pending.current = true;
    setBusy(true);
    setError("");
    try {
      const result = await discardSoundChanges(archive.id, soundId, known.editRevision);
      if (!result || "error" in result) {
        if (mounted.current) {
          setError(result ?? ARCHIVE_CLOSED);
        }
        return;
      }
      if (result.discarded) {
        discarded.set(`${archive.id}/${soundId}`, result.editRevision);
        player.replay(archive.id, soundId);
      }
      if (mounted.current) {
        setChanges(result.changes);
        setAsking(false);
      }
    } catch (reason) {
      if (mounted.current) {
        setError(reason);
      }
    } finally {
      pending.current = false;
      if (mounted.current) {
        setBusy(false);
      }
    }
  }

  // Esc dismisses the question instead of closing the sidebar.
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== "Escape") {
      return;
    }

    event.preventDefault();
    event.stopPropagation();
    cancel(true);
  };
  const hint = discardHint(name, known?.others ?? 0);

  const actions = offered && (
    <div className={styles.actions}>
      <span className={styles.mark}>Changed</span>
      <button
        ref={button}
        type="button"
        className={styles.discard}
        aria-label={discardLabel(name)}
        aria-expanded={asking}
        data-asking={asking || undefined}
        title={hint}
        onClick={() => (asking ? cancel(false) : setAsking(true))}
      >
        <DiscardIcon />
      </button>
    </div>
  );

  let notice: ReactNode = null;
  if (offered && asking && known) {
    notice = (
      <div className={styles.question} role="group" aria-label="Discard changes" onKeyDown={onKeyDown}>
        <p>
          <strong>{breakable(discardQuestion(name))}</strong>
        </p>
        {known.others > 0 && <p>{breakable(sharedChanges(known.otherNames, known.others, known.shared))}</p>}
        {known.alsoUndoes.length > 0 && <p>{breakable(alsoReverts(known.alsoUndoes))}</p>}
        {error && (
          <div role="alert" className={styles.error}>
            <p>{breakable(error)}</p>
            <ErrorDetails details={failure?.details} />
          </div>
        )}
        <div className={styles.choices}>
          <button type="button" className={styles.cancel} disabled={busy} onClick={() => cancel(true)}>
            Cancel
          </button>
          <button
            type="button"
            className={styles.confirm}
            disabled={busy}
            autoFocus
            onClick={() => {
              void discard();
            }}
          >
            {busy ? "Discarding…" : "Discard changes"}
          </button>
        </div>
      </div>
    );
  } else if (error) {
    notice = (
      <div role="alert" className={styles.error}>
        <p>{breakable(error)}</p>
        <ErrorDetails details={failure?.details} />
      </div>
    );
  } else if (done && !offered) {
    notice = (
      <p role="status" className={styles.done}>
        {discardedNote(keysOf("edit.undo"))}
      </p>
    );
  }
  return { actions, notice };
}
