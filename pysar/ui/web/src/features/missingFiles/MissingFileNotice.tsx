import { type ReactElement, useSyncExternalStore } from "react";
import { soundLabel } from "../../core/wording/words";
import { MissingFileNoticeIcon } from "../../ui/icons";
import { FOUND_FILES_NOTE, NEEDS_IT, SEARCH_FOLDER_TITLE } from "../details/detailsWords";
import type { SoundPlayer } from "../player/SoundPlayer";
import styles from "./MissingFileNotice.module.css";
import { missingFileText } from "./missingFiles";

/**
 * Show a notice above the list while the held sound can't play because a file
 * that it needs is missing, like a stream file or a wave archive.
 *
 * Locate picks the missing file. Search folder looks in a folder for every
 * missing file of the archive. The sound plays once its file is found. After
 * a search, the notice says what was found until the user dismisses it.
 */
export function MissingFileNotice({ player }: { player: SoundPlayer }): ReactElement | null {
  const state = useSyncExternalStore(player.subscribe, player.getSnapshot);
  if (!state.sound) {
    return null;
  }

  if (!state.missingFile) {
    if (!state.locateMessage) {
      return null;
    }

    return (
      <section className={styles.notice} aria-label="Files found">
        <div className={styles.message} role="status">
          <strong>{state.locateMessage}</strong>
        </div>
        <button type="button" className={styles.button} onClick={() => player.dismissLocationMessage()}>
          Dismiss
        </button>
      </section>
    );
  }

  const { lead, path } = missingFileText(state.missingFile);
  const looked = state.missingFile.resolvedPath;
  const sound = soundLabel(state.sound.sound_id, state.sound.name);

  return (
    <section className={styles.notice} aria-label={lead} aria-busy={state.locatingFile}>
      <MissingFileNoticeIcon className={styles.icon} />
      <div className={styles.message}>
        <div role="alert">
          <strong>{lead}</strong> <span className={styles.file}>{path}</span>
        </div>
        <p>
          <span className={styles.sound}>{sound}</span> {NEEDS_IT}
        </p>
        {looked && (
          <p className={styles.path}>
            Not at <span>{looked}</span>
          </p>
        )}
        <p>{FOUND_FILES_NOTE}</p>
        {state.locateMessage && <p role="status">{state.locateMessage}</p>}
        {state.locateError && (
          <p className={styles.error} role="alert">
            {state.locateError}
          </p>
        )}
      </div>
      <div className={styles.actions}>
        <button
          type="button"
          className={styles.button}
          title="Pick the file"
          onClick={() => {
            void player.locateFile();
          }}
          disabled={state.locatingFile}
        >
          Locate…
        </button>
        <button
          type="button"
          className={styles.button}
          title={SEARCH_FOLDER_TITLE}
          onClick={() => {
            void player.locateFile("folder");
          }}
          disabled={state.locatingFile}
        >
          Search folder…
        </button>
        {state.locatingFile && <span role="status">Locating…</span>}
      </div>
    </section>
  );
}
