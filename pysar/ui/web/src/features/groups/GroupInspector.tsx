// The picked group's Details in the right sidebar: its facts on the label
// column, then the sounds whose files it loads.

import { useRef } from "react";
import type { GroupDetails } from "../../../shared/groups";
import { writeChip } from "../../core/search/soundSearch";
import { count } from "../../core/wording/words";
import type { ArchiveTab } from "../../core/workspace/useArchiveTabs";
import { useViewActions } from "../../core/workspace/viewActions";
import buttons from "../../ui/Button.module.css";
import view from "../../ui/details/Details.module.css";
import { Fact } from "../../ui/itemViews/ListDetailParts";
import { moreThan } from "../../ui/itemViews/listDetailModel";
import { moreLine, searchTitle } from "../../ui/itemViews/listWords";
import { moveBetweenRows, SectionHeading, TypePill, useShowSound } from "../../ui/panel/PanelParts";
import panel from "../../ui/panel/panel.module.css";
import { formatBytes } from "../details/useSoundDetails";
import styles from "./GroupInspector.module.css";
import {
  bytes,
  FACT_HINTS,
  LINKED,
  NO_SOUNDS,
  NOT_STORED,
  SOUNDS_HINT,
  SOUNDS_HINT_DS,
  UNNAMED_SEARCH,
} from "./groupsWords";

/** What Details shows for the Groups view. */
export interface GroupInspectorProps {
  archive: ArchiveTab;

  /** The picked group's details, or null while there are none to show. */
  details: GroupDetails | null;

  /** Whether details are the last group's while the picked group's load. */
  waiting: boolean;

  /** What Details says while details is null, like "Select a group.". */
  message: string;

  /** Whether message says why the details couldn't load. */
  failed: boolean;
}

/**
 * The picked group's Details. The last group's details stay, dimmed, while
 * those of a newly picked group load.
 */
export function GroupInspector({ archive, details, waiting, message, failed }: GroupInspectorProps) {
  return (
    <div className={`${view.inspector} ${styles.inspector}`} aria-busy={waiting || undefined}>
      {details ? (
        <>
          <GroupFacts details={details} />
          <GroupSounds archive={archive} details={details} />
        </>
      ) : (
        <p className={styles.message} data-error={failed || undefined} role={failed ? "alert" : "status"}>
          {message}
        </p>
      )}
    </div>
  );
}

function GroupFacts({ details }: { details: GroupDetails }) {
  return (
    <dl className={view.list}>
      <Fact label="Group">
        <span className={styles.id}>#{details.index}</span>
        {details.name && <span className={styles.aside}> {details.name}</span>}
      </Fact>
      <Fact label="Files" hint={FACT_HINTS.files}>
        {count(details.fileCount)}
      </Fact>
      <Fact label="Size" hint={FACT_HINTS.size}>
        {formatBytes(details.size)} <span className={styles.aside}>{bytes(details.size)}</span>
      </Fact>
      {details.linked && (
        <Fact label="Linked" hint={FACT_HINTS.linked}>
          {LINKED}
        </Fact>
      )}
      {details.externalPath && (
        <Fact label="Ships as" hint={FACT_HINTS.shipsAs}>
          {details.externalPath}
        </Fact>
      )}
      {!details.stored && (
        <Fact label="Stored" hint={FACT_HINTS.stored}>
          <span className={styles.warning}>{NOT_STORED}</span>
        </Fact>
      )}
    </dl>
  );
}

// The sounds whose files the group loads. A row reveals its sound in the
// sound list. Show sounds searches the list for all of them by the group's
// name, so an unnamed group can't search.
function GroupSounds({ archive, details }: { archive: ArchiveTab; details: GroupDetails }) {
  const showSound = useShowSound(archive.id);
  const actions = useViewActions();
  const rows = useRef<HTMLUListElement>(null);
  const { sounds } = details;
  const query = details.name ? writeChip({ key: "group", value: details.name }) : null;
  const more = moreThan(sounds.count, sounds.first.length);

  return (
    <section className={styles.section} aria-label="Sounds">
      <SectionHeading
        title="Sounds"
        count={sounds.count}
        hint={details.platform === "DS" ? SOUNDS_HINT_DS : SOUNDS_HINT}
        actions={
          <button
            type="button"
            className={`${buttons.button} ${buttons.sm}`}
            disabled={!query || !sounds.count}
            title={query ? searchTitle(query) : UNNAMED_SEARCH}
            onClick={() => {
              if (query) {
                actions.showSounds(archive.id, query);
              }
            }}
          >
            Show sounds
          </button>
        }
      />
      {sounds.count === 0 ? (
        <p className={styles.empty}>{NO_SOUNDS}</p>
      ) : (
        <ul ref={rows} className={panel.card} onKeyDown={event => moveBetweenRows(event, rows.current, "[data-row]")}>
          {sounds.first.map(sound => (
            <li key={sound.soundId} className={panel.cardRow}>
              <button
                type="button"
                className={`${panel.rowButton} ${styles.sound}`}
                disabled={!showSound}
                data-row=""
                onClick={() => showSound?.(sound.soundId)}
              >
                <span className={styles.id}>#{sound.soundId}</span>
                <TypePill type={sound.type} />
                <span className={styles.name}>{sound.name}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {more && <p className={styles.more}>{moreLine(more, Boolean(query))}</p>}
    </section>
  );
}
