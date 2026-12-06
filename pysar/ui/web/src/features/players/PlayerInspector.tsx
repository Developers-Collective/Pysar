// The picked player's Details in the right sidebar: its facts on the label
// column, then the sounds that play on it. A category's sounds show on the
// stage instead.

import type { PlayerDetails } from "../../../shared/players";
import { count } from "../../core/wording/words";
import type { ArchiveTab } from "../../core/workspace/useArchiveTabs";
import view from "../../ui/details/Details.module.css";
import { Fact } from "../../ui/itemViews/ListDetailParts";
import { channelRanges, describeMask } from "../../ui/itemViews/listDetailModel";
import { formatBytes } from "../details/useSoundDetails";
import styles from "./PlayerInspector.module.css";
import { PlayerSounds } from "./PlayerSounds";
import { ALL_FIT, checksSummary, DISABLED_LIMIT, exactBytes, FACT_HINTS, PLAYS, streamsOn } from "./playersWords";

/** What Details shows for the Players view. */
export interface PlayerInspectorProps {
  archive: ArchiveTab;

  /** The picked player's details, or null while there are none to show. */
  details: PlayerDetails | null;

  /** Whether details are the last player's while the picked player's load. */
  waiting: boolean;

  /** Whether the view lists the categories of a JAudio archive. */
  categories: boolean;

  /** What Details says while details is null, like "No players match.". */
  message: string;

  /** Whether message says why the details couldn't load. */
  failed: boolean;
}

/**
 * The picked player's Details. The last player's details stay, dimmed, while
 * those of a newly picked player load.
 */
export function PlayerInspector({ archive, details, waiting, categories, message, failed }: PlayerInspectorProps) {
  return (
    <div className={`${view.inspector} ${styles.inspector}`} aria-busy={waiting || undefined}>
      {details ? (
        <>
          <PlayerFacts details={details} categories={categories} />
          {details.settings.length > 0 && <PlayerSounds archive={archive} details={details} category={false} />}
        </>
      ) : (
        <p className={styles.message} data-error={failed || undefined} role={failed ? "alert" : "status"}>
          {message}
        </p>
      )}
    </div>
  );
}

function PlayerFacts({ details, categories }: { details: PlayerDetails; categories: boolean }) {
  const { playableSoundCount, heapSize, channelFlags, streamChannels, needs, sounds } = details;
  const channels = streamChannels
    ? streamsOn(channelRanges(streamChannels))
    : channelFlags === null
      ? null
      : describeMask(channelFlags);

  return (
    <dl className={view.list}>
      <Fact label={categories ? "Category" : "Player"}>
        <span className={styles.id}>#{details.index}</span>
        {details.name && <span className={styles.aside}> {details.name}</span>}
      </Fact>
      {details.plays !== "all" && <Fact label="Plays">{PLAYS[details.plays]}</Fact>}
      {playableSoundCount !== null && (
        <Fact label="Max sounds" hint={FACT_HINTS.maxSounds}>
          {playableSoundCount === 0 && sounds.count > 0 ? (
            <span className={styles.warning}>{DISABLED_LIMIT}</span>
          ) : (
            count(playableSoundCount)
          )}
        </Fact>
      )}
      {heapSize !== null && (
        <Fact label="Heap size" hint={FACT_HINTS.heap}>
          {heapSize ? (
            <>
              {formatBytes(heapSize)} <span className={styles.aside}>{exactBytes(heapSize)}</span>
            </>
          ) : (
            "None"
          )}
        </Fact>
      )}
      {channels !== null && (
        <Fact label="Channels" hint={FACT_HINTS.channels}>
          {channels}
        </Fact>
      )}
      <Fact label="Sounds">{count(sounds.count)}</Fact>
      {needs && sounds.count > 0 && (
        <Fact label="Checks" hint={FACT_HINTS.checks}>
          {needs.unplayableCount || needs.unloadedCount ? (
            <span className={styles.warning}>{checksSummary(needs.unplayableCount, needs.unloadedCount)}</span>
          ) : (
            ALL_FIT
          )}
        </Fact>
      )}
    </dl>
  );
}
