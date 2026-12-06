// The Alto events and BGM events that can play a recording
// (views/alto_structure.py), in a stream's Details. Clicking one shows it in
// the Events view. The host links the events once per tab. Until then it
// answers pending, and the page asks again after PENDING_MS.

import { useEffect, useState } from "react";
import type { RecordingUses as Uses } from "../../../../shared/altoStructure";
import type { ArchiveDocument, SoundRow } from "../../../../shared/archives";
import { count } from "../../../core/wording/words";
import { useViewActions } from "../../../core/workspace/viewActions";
import view from "../../../ui/details/Details.module.css";
import { getRecordingUses } from "../detailsHost";
import { andMoreLower, NO_EVENT } from "../detailsWords";
import styles from "../GameInfo.module.css";
import uses from "./RecordingUses.module.css";

const PENDING_MS = 500;

/** The Used by section: the BGM and Alto events that play a recording. */
export function RecordingUses({ archive, sound }: { archive: ArchiveDocument; sound: SoundRow }) {
  const found = useUses(archive.id, sound.sound_id);
  const actions = useViewActions();
  if (!found?.available) {
    return null;
  }

  const title = "Used by";
  if (found.pending) {
    return (
      <section className={view.section} aria-label={title}>
        <h4 className={view.heading}>{title}</h4>
        <p className={styles.alias} role="status">
          Loading…
        </p>
      </section>
    );
  }
  const events = found.events ?? [];
  const music = found.music ?? [];
  const total = (found.eventCount ?? 0) + (found.musicCount ?? 0);
  const more = total - events.length - music.length;
  return (
    <section className={view.section} aria-label={title}>
      <h4 className={view.heading}>
        {title}
        {total > 0 && <span>{count(total)}</span>}
      </h4>
      {total === 0 ? (
        <p className={styles.alias}>{NO_EVENT}</p>
      ) : (
        <ul className={styles.lines}>
          {music.map(name => (
            <li key={`m/${name}`}>
              <button
                type="button"
                className={uses.link}
                onClick={() =>
                  actions.showEvent(archive.id, {
                    id: null,
                    query: name,
                  })
                }
              >
                {name}
              </button>{" "}
              <span className={uses.user}>BGM</span>
            </li>
          ))}
          {events.map(event => (
            <li key={event.index}>
              <button
                type="button"
                className={uses.link}
                onClick={() =>
                  actions.showEvent(archive.id, {
                    id: `s${event.index}`,
                    query: `${event.key} ${event.user}`,
                  })
                }
              >
                {event.key}
              </button>{" "}
              <span className={uses.user}>{event.user}</span>
            </li>
          ))}
          {more > 0 && <li>{andMoreLower(more)}</li>}
        </ul>
      )}
    </section>
  );
}

function useUses(archiveId: string, soundId: number): Uses | null {
  const [found, setFound] = useState<{ key: string; uses: Uses | null } | null>(null);
  const key = `${archiveId}/${soundId}`;
  useEffect(() => {
    let live = true;
    let timer = 0;
    const ask = () => {
      void getRecordingUses(archiveId, soundId).then(
        answer => {
          if (!live) {
            return;
          }

          setFound({ key, uses: answer });
          if (answer.pending) {
            timer = window.setTimeout(ask, PENDING_MS);
          }
        },
        () => {
          if (live) {
            setFound({ key, uses: null });
          }
        },
      );
    };
    ask();
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [archiveId, soundId, key]);
  return found?.key === key ? found.uses : null;
}
