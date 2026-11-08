import { useSyncExternalStore } from "react";
import { MissingFileNoticeIcon } from "../icons";
import type { SoundPlayer } from "./SoundPlayer";
import styles from "./MissingStreamNotice.module.css";

export function MissingStreamNotice({ player }: { player: SoundPlayer }) {
  const state = useSyncExternalStore(player.subscribe, player.getSnapshot);
  if (!state.sound) return null;
  if (!state.missingStream) return state.locateMessage ? <section className={styles.notice} aria-label="Stream files found">
    <div className={styles.message} role="status"><strong>{state.locateMessage}</strong></div>
    <button type="button" onClick={() => player.dismissLocationMessage()}>Dismiss</button>
  </section> : null;
  const path = state.missingStream.resolvedPath ?? state.missingStream.storedPath;
  return <section className={styles.notice} aria-label="Missing stream file" aria-busy={state.locatingStream}>
    <MissingFileNoticeIcon className={styles.icon} />
    <div className={styles.message}>
      <div role="alert"><strong>Stream file not found</strong><span className={styles.sound}>{state.sound.name}</span></div>
      <p className={styles.path}>{path ? <>Expected: <span>{path}</span></> : "No audio or file path found."}</p>
      <p>Locate a file or search a folder. Matches last until this tab closes; stored paths are unchanged.</p>
      {state.locateMessage && <p role="status">{state.locateMessage}</p>}
      {state.locateError && <p className={styles.error} role="alert">{state.locateError}</p>}
    </div>
    <div className={styles.actions}>
      <button type="button" onClick={() => { void player.locateStream(); }} disabled={state.locatingStream}>Locate file…</button>
      <button type="button" onClick={() => { void player.locateStream("folder"); }} disabled={state.locatingStream}>Search folder…</button>
      {state.locatingStream && <span role="status">Loading…</span>}
    </div>
  </section>;
}
