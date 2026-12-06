// The sequence editor: score above MML code, with the label navigator in the
// left sidebar. SequenceEditor loads or reloads the draft. DocumentEditor holds
// the open editor's state and wiring.

import { useCallback, useEffect, useRef, useState } from "react";
import type { ArchiveDocument, SoundRow } from "../../../shared/archives";
import { useViewStatus } from "../../core/workspace/viewStatus";
import { ErrorDetails, useInlineError } from "../../ui/notify/ErrorDetails";
import { SidebarTakeover } from "../../ui/sidebar/Sidebar";
import type { SoundPlayer } from "../player/SoundPlayer";
import { DocumentEditor } from "./DocumentEditor";
import { ARCHIVE_CLOSED } from "./editorWords";
import styles from "./SequenceEditor.module.css";
import { SequenceListing } from "./SequenceListing";
import { NavigatorPlaceholder } from "./SequenceStarts";
import { draftChanged, makeRoom, type SequenceDraft, type SequenceDrafts, shownAs } from "./sequenceDrafts";
import { getSequenceSource, setSequenceDraft } from "./sequenceHost";

export type { EditorLayout, SequenceDraft, SequenceDrafts } from "./sequenceDrafts";

/**
 * Open a sequence sound in the editor.
 *
 * The draft kept in drafts is used when there is one. Otherwise the
 * sequence's source loads from the archive. A sequence that Pysar can't edit
 * shows as a read-only listing instead.
 */
export function SequenceEditor({
  archive,
  sound,
  player,
  drafts,
  onBack,
  onOpen,
}: {
  archive: ArchiveDocument;
  sound: SoundRow;
  player: SoundPlayer;
  drafts: SequenceDrafts;
  onBack(): void;
  onOpen(sound: SoundRow): void;
}) {
  const key = `${archive.id}/${sound.sound_id}`;
  const [draft, setDraft] = useState<SequenceDraft | null>(() => drafts.get(key) ?? null);
  const [failure, setError] = useInlineError();
  const error = failure?.message ?? "";

  // The draft being replaced by the archive's version. The new draft inherits
  // its view settings and scroll position. Restoring the scroll also leaves
  // focus alone, as after an archive undo.
  const shown = useRef<{ key: string; draft: SequenceDraft } | null>(null);
  const reload = useCallback(() => {
    const old = drafts.get(key);
    if (old) {
      shown.current = { key, draft: old };

      // Ignore failures. The archive's tab may be closing.
      if (draftChanged(old)) {
        void setSequenceDraft(archive.id, sound.sound_id, false).catch(() => {});
      }
    }
    drafts.delete(key);
    setError("");
    setDraft(null);
  }, [archive.id, sound.sound_id, key, drafts]);

  useEffect(() => {
    if (draft) {
      return;
    }

    let active = true;
    void getSequenceSource(archive.id, sound.sound_id)
      .then(document => {
        if (!active) {
          return;
        }

        if (!document) {
          throw new Error(ARCHIVE_CLOSED);
        }

        if ("error" in document) {
          throw new Error(document.error);
        }

        makeRoom(drafts);

        // The old editor stored its scroll in the draft when it unmounted.
        const was = shown.current?.key === key ? shown.current.draft : null;
        shown.current = null;
        const kept: Partial<SequenceDraft> = was ? shownAs(was) : {};
        const value = {
          ...kept,
          document,
          text: document.source,
          baseline: document.source,
          entryLabel: document.entryLabel,
          baselineEntry: document.entryLabel,
        };
        drafts.set(key, value);
        setDraft(value);
      })
      .catch(reason => {
        if (active) {
          setError(reason);
        }
      });
    return () => {
      active = false;
    };
  }, [archive.id, sound.sound_id, key, draft, drafts]);

  // Until the draft loads, the status bar shows the selected sound. Then the
  // listing or the editor reports its own status.
  useViewStatus(
    archive.id,
    draft ? null : { selection: { id: sound.sound_id, name: sound.name }, counts: [], hints: [] },
  );
  return (
    <section className={styles.workspace} aria-label="Sequence editor">
      {/* Reserve the navigator's sidebar while loading or reloading. */}
      <SidebarTakeover side="left" title="Outline" label="Sequence">
        <NavigatorPlaceholder error={error} />
      </SidebarTakeover>
      {draft && draft.document.details.readOnly ? (
        <SequenceListing
          key={key}
          archive={archive}
          sound={sound}
          player={player}
          document={draft.document}
          onBack={onBack}
        />
      ) : draft ? (
        <DocumentEditor
          key={key}
          archive={archive}
          sound={sound}
          player={player}
          draft={draft}
          drafts={drafts}
          onBack={onBack}
          onOpen={onOpen}
          onReload={reload}
        />
      ) : (
        <div className={styles.loading}>
          {error ? (
            <>
              <div role="alert">
                <p>{error}</p>
                <ErrorDetails details={failure?.details} />
              </div>
              <button onClick={onBack}>Back to sounds</button>
            </>
          ) : (
            <>
              <span className={styles.loadingLanes} aria-hidden="true">
                <span />
                <span />
                <span />
              </span>
              <p role="status">Loading…</p>
            </>
          )}
        </div>
      )}
    </section>
  );
}
