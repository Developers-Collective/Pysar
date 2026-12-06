import { useEffect, useState } from "react";
import type { GameInfo } from "../../../shared/archiveInfo";
import type { ArchiveDocument, SoundRow } from "../../../shared/archives";
import view from "../../ui/details/Details.module.css";
import { getGameInfo } from "./detailsHost";
import styles from "./GameInfo.module.css";

/**
 * What the game does with a sound beyond the archive, as pysar_core knows it
 * (desktop.getGameInfo in pysar/ui/sessions/archive_info.py). One card per
 * section, like the stages that play a piece of music. Renders nothing when
 * pysar_core knows nothing more. Refetched after every edit.
 */
export function GameInfoSections({ archive, sound }: { archive: ArchiveDocument; sound: SoundRow }) {
  const info = useGameInfo(archive, sound);
  if (!info || (!info.sections.length && !info.name)) {
    return null;
  }

  return (
    <>
      {info.name && !info.sections.length && <p className={styles.alias}>In the game: {info.name}</p>}
      {info.sections.map((section, index) => (
        <section key={`${section.title}/${index}`} className={view.section} aria-label={section.title}>
          <h4 className={view.heading}>
            {section.title}
            {index === 0 && info.name && <span>{info.name}</span>}
          </h4>
          {section.facts.length > 0 && (
            <dl className={styles.facts}>
              {section.facts.map(fact => (
                <div key={fact.label}>
                  <dt>{fact.label}</dt>
                  <dd>{fact.value}</dd>
                </div>
              ))}
            </dl>
          )}
          {section.lines.length > 0 && (
            <ul className={styles.lines}>
              {section.lines.map((line, place) => (
                <li key={place}>{line}</li>
              ))}
            </ul>
          )}
        </section>
      ))}
    </>
  );
}

/**
 * Fetch what the game does with a sound, and fetch it again after every edit.
 * The result is null while the fetch runs, when the host has no game info for
 * the sound and when the fetch fails.
 */
function useGameInfo(archive: ArchiveDocument, sound: SoundRow): GameInfo | null {
  const [found, setFound] = useState<{ key: string; info: GameInfo | null } | null>(null);
  const key = `${archive.id}/${sound.sound_id}/${archive.editRevision}`;
  useEffect(() => {
    let live = true;
    void getGameInfo(archive.id, sound.sound_id).then(
      info => {
        if (live) {
          setFound({ key, info });
        }
      },
      () => {
        if (live) {
          setFound({ key, info: null });
        }
      },
    );
    return () => {
      live = false;
    };
  }, [archive.id, sound.sound_id, key]);

  return found?.key === key ? found.info : null;
}
