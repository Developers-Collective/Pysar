import { useEffect, useLayoutEffect, useRef } from "react";
import type { ArchiveDocument } from "../../shared/archives";
import type { SequenceDraft, SequenceDrafts } from "../sequences/SequenceEditor";
import { goneOf, heldBy, sameSound, type HeldSound, type HoldsSounds } from "./soundPresence";
import { keepSelectedSounds } from "./soundSelection";

// Drops references to sounds an edit, undo or redo removed (see soundPresence.ts). Covers the
// tabs' inspectors and sequence editors, the sequence drafts and the selection of hidden lists.
// shell/useArchiveTabs.ts already drops sounds past the archive's count. The player and the
// visible list handle their own.

type Tab = Pick<ArchiveDocument, "id" | "summary"> & HoldsSounds<HeldSound>;

/** Splits a draft key ("<archive>/<sound id>"). */
function draftOf(key: string): { id: string; soundId: number } {
  const at = key.lastIndexOf("/");
  return { id: key.slice(0, at), soundId: Number(key.slice(at + 1)) };
}

const changed = (draft: SequenceDraft) => draft.text !== draft.baseline || draft.entryLabel !== draft.baselineEntry;

/** Drops a gone sound's draft and tells the host it's no longer unsaved work. */
function dropDraft(drafts: SequenceDrafts, key: string) {
  const draft = drafts.get(key);
  if (!draft) return;
  drafts.delete(key);
  const { id, soundId } = draftOf(key);
  if (changed(draft)) void window.desktop.setSequenceDraft(id, soundId, false).catch(() => {});
}

/** Drops held sounds their archives no longer have. Sounds past the count go as soon as the
    state arrives. After an archive change it also drops sounds whose index now holds another
    sound. forget does that for the tabs. */
export function useGoneSounds(tabs: readonly Tab[], forget: (id: string, sounds: readonly HeldSound[]) => void, drafts: SequenceDrafts): void {
  useLayoutEffect(() => {
    const counts = new Map(tabs.map(tab => [tab.id, tab.summary.sound_count]));
    for (const key of [...drafts.keys()]) {
      const { id, soundId } = draftOf(key);
      const count = counts.get(id);
      if (count !== undefined && soundId >= count) dropDraft(drafts, key);
    }
    for (const tab of tabs) keepSelectedSounds(tab.id, sound => sound.soundId < tab.summary.sound_count);
  }, [tabs, drafts]);

  const latest = useRef(tabs);
  latest.current = tabs;
  useEffect(() => window.desktop.onArchiveChange(change => {
    const tab = latest.current.find(each => each.id === change.id);
    if (!tab) return;
    const prefix = `${change.id}/`;
    const drafted = [...drafts].filter(([key]) => key.startsWith(prefix))
      .map(([key, draft]) => ({ sound_id: draftOf(key).soundId, name: draft.document.details.name }));
    const held: HeldSound[] = [...heldBy(tab), ...drafted];
    if (!held.length) return;
    // Ask the host. The tabs here may not have the changed state yet.
    void goneOf((id, soundId) => window.desktop.getSoundRow(id, soundId), change.id, held).then(gone => {
      if (!gone.length) return;
      forget(change.id, gone);
      for (const sound of gone) {
        const key = `${prefix}${sound.sound_id}`;
        const draft = drafts.get(key);
        if (draft && sameSound(sound, { sound_id: sound.sound_id, name: draft.document.details.name })) dropDraft(drafts, key);
      }
    });
  }), [forget, drafts]);
}
