import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import type { TabDrop } from "../../shared/archives";
import { ALL_KINDS } from "../core/search/searchTypes";
import { forgetClosedArchives } from "../core/workspace/archiveCaches";
import { getSoundPage, onDetachTabRequested } from "../core/workspace/archiveHost";
import { useGroupMatches } from "../core/workspace/useGroupMatches";
import { SoundPlayer } from "../features/player/SoundPlayer";
import type { SequenceDrafts } from "../features/sequenceEditor/sequenceDrafts";
import { SoundDataSource } from "../features/soundList/SoundDataSource";
import { useGoneSounds } from "../features/soundList/useGoneSounds";
import { handOver, takeOver } from "../shell/tabs/tabHandoff";
import { sequenceEditor } from "./ArchivePanels";
import { type Archives, closedDraftKeys } from "./appModel";

// Delay in ms to let startup paint before fetching the editor's chunk.
const EDITOR_PRELOAD_MS = 1500;

interface ArchiveGroup {
  members: Archives["group"];
  matches: ReturnType<typeof useGroupMatches>;
  select: Archives["select"];
}

/** What the views of the open archives share for this window's lifetime. */
export interface ArchiveResources {
  drafts: SequenceDrafts;
  sounds: SoundDataSource;
  player: SoundPlayer;

  /** Archives sharing one strip tab, such as archives inside a ROM. */
  group: ArchiveGroup;

  /** Resolves to false if the host keeps the tab in this window. */
  detachTab(id: string, drop?: TabDrop): Promise<boolean>;
}

/** Keep playback and drafts alive while tabs switch their visible views. */
export function useArchiveResources(archives: Archives): ArchiveResources {
  const [drafts] = useState<SequenceDrafts>(() => new Map());
  const [sounds] = useState(() => new SoundDataSource(getSoundPage));
  const [player] = useState(() => new SoundPlayer());

  useResourceLifetime(archives, sounds, player, drafts);
  useTabHandoffs(archives, sounds, drafts);

  const matches = useGroupMatches(archives.group, archives.active?.query ?? "", archives.active?.types ?? ALL_KINDS);
  const group = useMemo(
    () => ({ members: archives.group, matches, select: archives.select }),
    [archives.group, matches, archives.select],
  );

  const detachTab = useTabDetach(archives, sounds, drafts);

  return { drafts, sounds, player, group, detachTab };
}

function useResourceLifetime(
  archives: Archives,
  sounds: SoundDataSource,
  player: SoundPlayer,
  drafts: SequenceDrafts,
): void {
  // Closed tabs must release drafts before any arriving tab is restored.
  useLayoutEffect(() => {
    const archiveIds = archives.tabs.map(tab => tab.id);
    const closed = closedDraftKeys(drafts.keys(), archiveIds);
    for (const key of closed) {
      drafts.delete(key);
    }
  }, [archives.tabs, drafts]);

  // Fetch once per mount. A later rebuild may remove the unloaded chunk.
  useEffect(() => {
    const timer = window.setTimeout(sequenceEditor.preload, EDITOR_PRELOAD_MS);

    return () => window.clearTimeout(timer);
  }, []);

  useLayoutEffect(() => {
    player.retain(archives.tabs.map(tab => tab.id));

    // Undo can remove sounds the player still holds, such as a paste's.
    for (const tab of archives.tabs) {
      player.recount(tab.id, tab.summary.sound_count);
    }

    if (archives.tabs.length) {
      player.prepare();
    }
  }, [archives.tabs, player]);

  // Clear removed sounds from Details and editors too. Hidden list
  // selections and saved drafts must not bring them back later.
  useGoneSounds(archives.tabs, archives.forgetSounds, drafts);

  // StrictMode remounts the same player in development. Attach again after
  // the previous cleanup disconnected it.
  useLayoutEffect(() => {
    player.attach();

    return () => player.dispose();
  }, [player]);

  // Release closed archives before an incoming handoff fills the cache.
  useLayoutEffect(() => {
    sounds.retain(archives.tabs.map(tab => tab.id));
  }, [archives.tabs, sounds]);

  // Feature caches also outlive their mounted views.
  useEffect(() => {
    forgetClosedArchives(archives.tabs.map(tab => tab.id));
  }, [archives.tabs]);

  // Dropping the window must release cached pages even without a tab update.
  useLayoutEffect(() => {
    return () => sounds.retain([]);
  }, [sounds]);
}

/** Detach a tab into its own window. The host can ask for it too. */
function useTabDetach(
  archives: Archives,
  sounds: SoundDataSource,
  drafts: SequenceDrafts,
): ArchiveResources["detachTab"] {
  const detachTab = (id: string, drop?: TabDrop): Promise<boolean> => {
    const tab = archives.tabs.find(each => each.id === id);
    if (!tab) {
      return Promise.resolve(false);
    }

    // Unmount first so the list and editor save their state for handOver.
    if (id === archives.activeId) {
      flushSync(() => archives.leave(id));
    }

    return archives.detach(id, handOver(tab, sounds, drafts), drop);
  };

  // The host listener is added once. The ref reaches the latest tabs
  // without reconnecting that listener on every render.
  const latestDetach = useRef(detachTab);
  latestDetach.current = detachTab;

  useEffect(() => {
    return onDetachTabRequested(({ id }) => {
      void latestDetach.current(id);
    });
  }, []);

  return detachTab;
}

function useTabHandoffs(archives: Archives, sounds: SoundDataSource, drafts: SequenceDrafts): void {
  const { tabs, received } = archives;

  // Run after cache retention. Restore the handoff before received clears
  // arriving and lets the views mount and read their saved state.
  useLayoutEffect(() => {
    for (const tab of tabs) {
      if (!tab.arriving) {
        continue;
      }

      takeOver(tab.id, tab.arriving, sounds, drafts);
      received(tab.id);
    }
  }, [tabs, sounds, drafts, received]);
}
