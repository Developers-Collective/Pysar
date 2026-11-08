import { useEffect, useState } from "react";
import type { RecordingUses as Uses } from "../../shared/altoStructure";
import type { ArchiveDocument, SoundRow } from "../../shared/archives";
import { useViewActions } from "../views/viewActions";
import view from "./StreamView.module.css";
import styles from "./GameInfo.module.css";
import uses from "./RecordingUses.module.css";

// The Alto events and BGM events that can play a recording (views/alto_structure.py), for the
// stream inspector. Clicking one shows it in the Events view. The host links events once per tab
// and answers pending until then.

const PENDING_MS = 500;

export function RecordingUses({ archive, sound }: { archive: ArchiveDocument; sound: SoundRow }) {
  const found = useUses(archive.id, sound.sound_id);
  const actions = useViewActions();
  if (!found?.available) return null;
  const title = "Used by";
  if (found.pending) return <section className={view.section} aria-label={title}><h4 className={view.heading}>{title}</h4>
    <p className={styles.alias} role="status">Loading…</p></section>;
  const events = found.events ?? [];
  const music = found.music ?? [];
  const total = (found.eventCount ?? 0) + (found.musicCount ?? 0);
  const more = total - events.length - music.length;
  return <section className={view.section} aria-label={title}>
    <h4 className={view.heading}>{title}{total > 0 && <span>{total.toLocaleString("en-US")}</span>}</h4>
    {total === 0 ? <p className={styles.alias}>No event plays this recording.</p> : <ul className={styles.lines}>
      {music.map(name => <li key={`m/${name}`}><button type="button" className={uses.link}
        onClick={() => actions.showEvent(archive.id, { id: null, query: name })}>{name}</button> <span className={uses.user}>BGM</span></li>)}
      {events.map(event => <li key={event.index}><button type="button" className={uses.link}
        onClick={() => actions.showEvent(archive.id, { id: `s${event.index}`, query: `${event.key} ${event.user}` })}>{event.key}</button> <span className={uses.user}>{event.user}</span></li>)}
      {more > 0 && <li>and {more.toLocaleString("en-US")} more</li>}
    </ul>}
  </section>;
}

function useUses(archiveId: string, soundId: number): Uses | null {
  const [found, setFound] = useState<{ key: string; uses: Uses | null } | null>(null);
  const key = `${archiveId}/${soundId}`;
  useEffect(() => {
    let live = true;
    let timer = 0;
    const ask = () => {
      void window.desktop.getRecordingUses(archiveId, soundId).then(answer => {
        if (!live) return;
        setFound({ key, uses: answer });
        if (answer.pending) timer = window.setTimeout(ask, PENDING_MS);
      }, () => { if (live) setFound({ key, uses: null }); });
    };
    ask();
    return () => { live = false; window.clearTimeout(timer); };
  }, [archiveId, soundId, key]);
  return found?.key === key ? found.uses : null;
}
