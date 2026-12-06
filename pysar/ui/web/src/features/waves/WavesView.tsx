// Waves view: every wave of the archive's wave archives (SWAR/RWAR/CWAR/FWAR
// and raw Wii waves). The wave archives sit in a column beside the wave list.
// The host reads the waves from the archive headers (views/waves_view.py) and
// the list refetches after each edit. The selected wave shows in Details and
// plays in the toolbar's wave player.

import { type ReactNode, useEffect, useMemo, useState } from "react";
import type { WaveList, WaveRow } from "../../../shared/waves";
import { keptAnswers, useHostFetch } from "../../core/useHostFetch";
import type { ArchiveTab } from "../../core/workspace/useArchiveTabs";
import { useViewStatus } from "../../core/workspace/viewStatus";
import { ViewIcon } from "../../ui/icons";
import { EmptyState, ViewHeader } from "../../ui/panel/PanelParts";
import panel from "../../ui/panel/panel.module.css";
import { useOpenSidebarOnce } from "../../ui/sidebar/Sidebar";
import { useWaveActions } from "./useWaveActions";
import { useWaveCommands } from "./useWaveCommands";
import { useWaveDeletion } from "./useWaveDeletion";
import { useWavePlayback } from "./useWavePlayback";
import { useWaveView } from "./useWaveView";
import { WaveArchiveList } from "./WaveArchiveList";
import { WaveGrid } from "./WaveGrid";
import { WaveOutside } from "./WaveOutside";
import { WaveRowMenu } from "./WaveRowMenu";
import styles from "./WavesView.module.css";
import { waveCounts, waveHints } from "./waveStatusWords";
import { getWaves } from "./wavesHost";
import {
  archiveShortLabel,
  listedScope,
  scopeWaves,
  sortWaves,
  steppedWave,
  type WaveScope,
  waveKey,
} from "./wavesModel";
import { listFailed, wavePlace } from "./wavesWords";

interface WavesViewProps {
  archive: ArchiveTab;
  modeControl?: ReactNode;
}

// How many archives keep their last wave list so returning shows it at once.
const LISTS_KEPT = 6;
const lists = keptAnswers<WaveList | null>(LISTS_KEPT, list => Boolean(list));

/**
 * The Waves view: the archive's wave archives beside a list of their waves.
 * Details shows the selected wave, and the toolbar's player plays it.
 */
export function WavesView({ archive, modeControl }: WavesViewProps) {
  const headingId = `waves-${archive.id}`;
  const { list, error } = useWaveList(archive);
  const view = useWaveView(archive.id);
  const playback = useWavePlayback(archive.id);
  const actions = useWaveActions(archive, playback);
  const [menu, setMenu] = useState<{ row: WaveRow; at: { x: number; y: number } } | null>(null);

  const scope = list ? listedScope(list, view.scope) : "all";
  const rows = useMemo(() => (list ? sortWaves(scopeWaves(list, scope), view.sort) : []), [list, scope, view.sort]);
  const selectedRow = list?.waves.find(row => waveKey(row) === view.selected) ?? null;
  const selectedArchive = selectedRow ? list?.archives[selectedRow.archive] : undefined;
  const deletion = useWaveDeletion({ archive, list, rows, actions, select: view.select });

  useOpenSidebarOnce("right");
  useWaveStatus(archive.id, list, rows.length, selectedRow);

  // The first wave in the list is selected once the list arrives, without
  // playing it.
  const { selected, select } = view;
  useEffect(() => {
    const first = rows[0];
    if (first && selected === null) {
      select(waveKey(first));
    }
  }, [rows, selected, select]);

  // A note on an export or replace belongs to the wave it was for.
  const { clearNote } = actions;
  useEffect(() => clearNote(), [selected, clearNote]);

  // A wave the user picks plays at once while Autoplay is on.
  function pick(row: WaveRow) {
    view.select(waveKey(row));
    if (playback.autoplay) {
      playback.audition(row);
    }
  }

  // The play button, a double click and Space select the wave quietly before
  // they play it. A pick would start it a second time with Autoplay on.
  function toggle(row: WaveRow) {
    view.select(waveKey(row));
    playback.toggle(row);
  }

  // Previous and Next play the wave they pick while a wave plays, or with
  // Autoplay on.
  function step(by: -1 | 1) {
    const next = steppedWave(rows, view.selected, by);
    if (!next) {
      return;
    }

    const sounding = playback.playing !== null;
    view.select(waveKey(next));
    if (sounding || playback.autoplay) {
      playback.audition(next);
    }
  }

  // Another scope keeps the selected wave when it has it. Otherwise its first
  // wave is selected, without playing it.
  function changeScope(next: WaveScope) {
    view.setScope(next);
    if (!list) {
      return;
    }

    const shown = sortWaves(scopeWaves(list, next), view.sort);
    if (!shown.some(row => waveKey(row) === view.selected)) {
      view.select(shown[0] ? waveKey(shown[0]) : null);
    }
  }

  const onKeyDown = useWaveCommands({ rows, selected: selectedRow, playback, step });
  const scopedArchive = typeof scope === "number" ? list?.archives[scope] : undefined;

  return (
    <section className={panel.view} aria-labelledby={headingId} onKeyDown={onKeyDown}>
      <ViewHeader
        id={headingId}
        title="Waves"
        count={list ? rows.length : null}
        archive={archive}
        actions={modeControl}
      />
      {list && list.archives.length > 0 ? (
        <div className={styles.layout}>
          <WaveArchiveList archiveId={archive.id} list={list} scope={scope} onScope={changeScope} />
          <div className={styles.waves}>
            <WaveGrid
              archiveId={archive.id}
              list={list}
              rows={rows}
              scoped={typeof scope === "number"}
              selected={view.selected}
              playing={playback.playing}
              sort={view.sort}
              onSort={view.sortBy}
              onPick={pick}
              onToggle={toggle}
              onStop={playback.stop}
              onDelete={deletion.run}
              onMenu={(row, at) => {
                view.select(waveKey(row));
                setMenu({ row, at });
              }}
              empty={scopedArchive?.error ?? "No waves"}
            />
          </div>
        </div>
      ) : (
        <div className={panel.body}>
          {list === null ? (
            <EmptyState icon={<ViewIcon view="waves" />} title="Waves unavailable" />
          ) : list ? (
            <EmptyState icon={<ViewIcon view="waves" />} title="No waves" />
          ) : error ? (
            <p className={panel.status} data-error="" role="alert">
              {listFailed(error)}
            </p>
          ) : (
            <p className={panel.status} role="status">
              Loading…
            </p>
          )}
        </div>
      )}
      {menu && (
        <WaveRowMenu
          row={menu.row}
          at={menu.at}
          archive={archive}
          playback={playback}
          actions={actions}
          deletion={deletion}
          onClose={() => setMenu(null)}
        />
      )}
      <WaveOutside
        archive={archive}
        archiveId={archive.id}
        selected={list ? view.selected : null}
        row={selectedRow}
        archiveLabel={selectedArchive ? archiveShortLabel(selectedArchive) : ""}
        playback={playback}
        actions={actions}
        deletion={deletion}
        canPrevious={steppedWave(rows, view.selected, -1) !== null}
        canNext={steppedWave(rows, view.selected, 1) !== null}
        onStep={step}
      />
    </section>
  );
}

/**
 * The archive's wave list from desktop.getWaves. The last list stays while
 * a refetch runs. list is undefined until the host first answers. It is
 * null when the host has no getWaves call.
 */
function useWaveList(archive: ArchiveTab): { list: WaveList | null | undefined; error: string | null } {
  const answer = useHostFetch<WaveList | null>(archive.id, String(archive.editRevision), () => getWaves(archive.id), {
    cache: lists,
  });

  return { list: answer.value, error: answer.error };
}

// The status bar names the selected wave by its wave archive and its index
// there, like "WA_VO_MARIO/3", and counts the waves.
function useWaveStatus(archiveId: string, list: WaveList | null | undefined, shown: number, row: WaveRow | null): void {
  const unreadable = list?.archives.filter(each => each.error) ?? [];
  const unused = list ? scopeWaves(list, "unused").length : 0;
  const archive = row ? list?.archives[row.archive] : undefined;

  useViewStatus(archiveId, {
    selection: row && archive ? { id: null, name: wavePlace(archiveShortLabel(archive), row.index) } : null,
    counts: list ? waveCounts(list.waves.length, list.archives.length, unused, unreadable.length, shown) : [],
    countsTitle: unreadable.length
      ? unreadable
          .map(each => `${each.label}: ${each.error}`)
          .slice(0, 12)
          .join("\n")
      : undefined,
    ...waveHints(Boolean(list?.canDelete)),
  });
}
