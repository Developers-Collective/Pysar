// Moving a tab's view state between windows (TabHandoff in shared/archives.ts). The old page
// builds it and the host passes it through. The new page applies it before the tab's views
// mount. The archive, its unsaved changes and its undo stay with the host.
import type { TabHandoff } from "../../shared/archives";
import type { SequenceDraft, SequenceDrafts } from "../sequences/SequenceEditor";
import type { SoundDataSource } from "../sounds/SoundDataSource";
import type { ArchiveTab } from "./useArchiveTabs";

// Draft fields that stay behind. The editor rebuilds its state from the text, losing its typing undo.
const LOCAL = new Set(["state"]);

/** Builds the handoff for a tab.

    The sound list saves its scroll and selection on unmount. Call this after the tab was
    hidden with useArchiveTabs' leave. */
export function handOver(tab: ArchiveTab, sounds: SoundDataSource, drafts: SequenceDrafts): TabHandoff {
  const prefix = `${tab.id}/`;
  return {
    query: tab.query,
    types: tab.types,
    tabView: tab.view,
    inspected: tab.inspected,
    sequence: tab.sequence,
    forwardSequence: tab.forwardSequence,
    // Keyed by the query as SoundList normalizes it
    view: sounds.view(tab.id, tab.query.trim().slice(0, 512), tab.types),
    drafts: [...drafts].filter(([key]) => key.startsWith(prefix)).map(([key, draft]) =>
      [Number(key.slice(prefix.length)), Object.fromEntries(Object.entries(draft).filter(([name]) => !LOCAL.has(name)))]),
  };
}

/** Applies a handoff. Call before the sound list and sequence editor mount, since they read it on mount. */
export function takeOver(id: string, handoff: TabHandoff, sounds: SoundDataSource, drafts: SequenceDrafts) {
  if (handoff.view) sounds.saveView(id, handoff.view);
  for (const [soundId, draft] of handoff.drafts ?? []) drafts.set(`${id}/${soundId}`, draft as unknown as SequenceDraft);
}
