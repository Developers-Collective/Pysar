// Forget sounds that edits, undo or redo removed from an archive. Details,
// sequence drafts and the selections of lists out of view can hold such
// sounds. Playback and the list in view clean up after themselves.

import { useEffect, useLayoutEffect, useRef } from "react";
import type { ArchiveDocument } from "../../../shared/archives";
import { getSoundRow, onArchiveChange } from "../../core/workspace/archiveHost";
import { goneOf, type HeldSound, type HoldsSounds, heldBy, sameSound } from "../../core/workspace/soundPresence";
import { keepSelectedSounds } from "../../core/workspace/soundSelection";
import type { SequenceDraft, SequenceDrafts } from "../sequenceEditor/SequenceEditor";
import { clearSequenceDraft } from "./soundListHost";

type Tab = Pick<ArchiveDocument, "id" | "summary"> & HoldsSounds<HeldSound>;

/** Split a draft key, like "archive/117", into its archive ID and sound ID. */
function draftOf(key: string): { id: string; soundId: number } {
  const at = key.lastIndexOf("/");
  return { id: key.slice(0, at), soundId: Number(key.slice(at + 1)) };
}

const changed = (draft: SequenceDraft) => draft.text !== draft.baseline || draft.entryLabel !== draft.baselineEntry;

/** Drop a gone sound's draft and tell the host it's no longer unsaved work. */
function dropDraft(drafts: SequenceDrafts, key: string): void {
  const draft = drafts.get(key);
  if (!draft) {
    return;
  }

  drafts.delete(key);
  const { id, soundId } = draftOf(key);
  if (changed(draft)) {
    void clearSequenceDraft(id, soundId).catch(() => {});
  }
}

/**
 * Forget the sounds that the tabs and the sequence drafts hold once their
 * archive no longer has them.
 *
 * Drafts and selected sounds past the archive's sound count go as soon as the
 * tab's new state arrives. After an archive change the host is asked about
 * every held sound. A sound whose ID now belongs to another sound goes too.
 * forget gets the gone sounds of one tab and removes them from that tab.
 */
export function useGoneSounds(
  tabs: readonly Tab[],
  forget: (id: string, sounds: readonly HeldSound[]) => void,
  drafts: SequenceDrafts,
): void {
  useLayoutEffect(() => {
    const counts = new Map(tabs.map(tab => [tab.id, tab.summary.sound_count]));
    for (const key of [...drafts.keys()]) {
      const { id, soundId } = draftOf(key);
      const count = counts.get(id);
      if (count !== undefined && soundId >= count) {
        dropDraft(drafts, key);
      }
    }

    for (const tab of tabs) {
      keepSelectedSounds(tab.id, sound => sound.soundId < tab.summary.sound_count);
    }
  }, [tabs, drafts]);

  // The host's listener stays across renders. It reads the tabs of the latest
  // render through this ref.
  const latest = useRef(tabs);
  latest.current = tabs;

  useEffect(() => {
    return onArchiveChange(change => {
      const tab = latest.current.find(each => each.id === change.id);
      if (!tab) {
        return;
      }

      const prefix = `${change.id}/`;
      const held: HeldSound[] = [...heldBy(tab)];
      for (const [key, draft] of drafts) {
        if (key.startsWith(prefix)) {
          held.push({ sound_id: draftOf(key).soundId, name: draft.document.details.name });
        }
      }

      if (!held.length) {
        return;
      }

      // Ask the host. The tabs here may not have the changed state yet.
      void goneOf(getSoundRow, change.id, held).then(gone => {
        if (!gone.length) {
          return;
        }

        forget(change.id, gone);
        for (const sound of gone) {
          const key = `${prefix}${sound.sound_id}`;
          const draft = drafts.get(key);
          if (draft && sameSound(sound, { sound_id: sound.sound_id, name: draft.document.details.name })) {
            dropDraft(drafts, key);
          }
        }
      });
    });
  }, [forget, drafts]);
}
