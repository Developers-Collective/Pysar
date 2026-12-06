import { useRef } from "react";
import type { PlayerDetails } from "../../../shared/players";
import { writeChip } from "../../core/search/soundSearch";
import type { ArchiveTab } from "../../core/workspace/useArchiveTabs";
import { useViewActions } from "../../core/workspace/viewActions";
import buttons from "../../ui/Button.module.css";
import { moreThan } from "../../ui/itemViews/listDetailModel";
import { moreLine, searchTitle } from "../../ui/itemViews/listWords";
import { moveBetweenRows, SectionHeading, TypePill, useShowSound } from "../../ui/panel/PanelParts";
import panel from "../../ui/panel/panel.module.css";
import styles from "./PlayerSounds.module.css";
import { CATEGORY_SOUNDS_HINT, NO_CATEGORY_SOUNDS, NO_PLAYER_SOUNDS, SOUNDS_HINT, unnamedSearch } from "./playersWords";

/** A player or a category whose sounds to list. */
export interface PlayerSoundsProps {
  archive: ArchiveTab;
  details: PlayerDetails;

  /** Whether details is a JAudio category, not a player. */
  category: boolean;
}

/**
 * The first sounds of a player or a category under a heading with their
 * count. A row reveals its sound in the sound list. Show sounds searches the
 * list for all of them by the player's name, so an unnamed player can't
 * search.
 */
export function PlayerSounds({ archive, details, category }: PlayerSoundsProps) {
  const showSound = useShowSound(archive.id);
  const actions = useViewActions();
  const rows = useRef<HTMLUListElement>(null);
  const { sounds } = details;
  const query = details.name ? writeChip({ key: "player", value: details.name }) : null;
  const more = moreThan(sounds.count, sounds.first.length);

  return (
    <section className={styles.section} aria-label="Sounds">
      <SectionHeading
        title="Sounds"
        count={sounds.count}
        hint={category ? CATEGORY_SOUNDS_HINT : SOUNDS_HINT}
        actions={
          <button
            type="button"
            className={`${buttons.button} ${buttons.sm}`}
            disabled={!query || !sounds.count}
            title={query ? searchTitle(query) : unnamedSearch(category ? "category" : "player")}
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
        <p className={styles.empty}>{category ? NO_CATEGORY_SOUNDS : NO_PLAYER_SOUNDS}</p>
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
