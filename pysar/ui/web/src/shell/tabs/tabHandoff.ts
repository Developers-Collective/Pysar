// Move a tab's view state between windows through the host's TabHandoff.
// The destination page restores the state before the tab's views mount. The
// archive with its unsaved changes and undo history stays with the host.
//
// DOM IDs connect each strip tab to its archive panel. They come from the
// archive ID. It stays the same while tabs move or get renamed.

import type { TabHandoff } from "../../../shared/archives";
import type { ArchiveTab } from "../../core/workspace/useArchiveTabs";
import type { SequenceDraft, SequenceDrafts } from "../../features/sequenceEditor/sequenceDrafts";
import type { SoundDataSource } from "../../features/soundList/SoundDataSource";

export const archiveTabId = (id: string): string => `tab-${id}`;
export const archivePanelId = (id: string): string => `panel-${id}`;

// The destination editor rebuilds its state from draft text. Editor state
// stays in this window, so typing undo does not transfer.
const LOCAL = new Set(["state"]);

/** A sequence draft as it moves between windows, without its editor state. */
type HandedDraft = Omit<SequenceDraft, "state">;

/** Return whether fields from a handoff hold a draft's document and texts. */
function isHandedDraft(fields: Record<string, unknown>): fields is HandedDraft {
  return (
    typeof fields.document === "object" &&
    fields.document !== null &&
    typeof fields.text === "string" &&
    typeof fields.baseline === "string" &&
    typeof fields.entryLabel === "string" &&
    typeof fields.baselineEntry === "string"
  );
}

/**
 * Collect a tab's view state and sequence drafts for another window.
 *
 * If the tab is active, call useArchiveTabs' leave to unmount its views first.
 * The sound list saves its scroll position and selection when it unmounts.
 */
export function handOver(tab: ArchiveTab, sounds: SoundDataSource, drafts: SequenceDrafts): TabHandoff {
  // Match the normalization used to key the sound list's saved view.
  const view = sounds.view(tab.id, tab.query.trim().slice(0, 512), tab.types);

  const prefix = `${tab.id}/`;
  const tabDrafts: [number, Record<string, unknown>][] = [];
  for (const [key, draft] of drafts) {
    if (!key.startsWith(prefix)) {
      continue;
    }

    const fields = Object.entries(draft).filter(([name]) => !LOCAL.has(name));
    tabDrafts.push([Number(key.slice(prefix.length)), Object.fromEntries(fields)]);
  }

  return {
    query: tab.query,
    types: tab.types,
    tabView: tab.view,
    inspected: tab.inspected,
    sequence: tab.sequence,
    forwardSequence: tab.forwardSequence,
    view,
    drafts: tabDrafts,
  };
}

/**
 * Restore transferred sound-list state and sequence drafts before the sound
 * list and sequence editor mount and read this state.
 */
export function takeOver(id: string, handoff: TabHandoff, sounds: SoundDataSource, drafts: SequenceDrafts): void {
  if (handoff.view) {
    sounds.saveView(id, handoff.view);
  }

  for (const [soundId, fields] of handoff.drafts ?? []) {
    if (isHandedDraft(fields)) {
      drafts.set(`${id}/${soundId}`, fields);
    }
  }
}
