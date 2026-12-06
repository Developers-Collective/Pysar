import { type ReactElement, useEffect, useState } from "react";
import type { SoundRow } from "../../../shared/archives";
import { getSoundRow } from "../../core/workspace/archiveHost";
import type { ArchiveTab } from "../../core/workspace/tabState";
import { useViewStatus } from "../../core/workspace/viewStatus";
import { ErrorDetails, useInlineError } from "../../ui/notify/ErrorDetails";
import type { InlineError } from "../../ui/notify/errorModel";
import { SequenceInspector } from "../details/sequence/SequenceInspector";
import { StreamInspector } from "../details/stream/StreamInspector";
import { WaveInspector } from "../details/wave/WaveInspector";
import type { SoundPlayer } from "../player/SoundPlayer";
import styles from "./FileView.module.css";
import { FILE_HINTS, fileCounts, NO_SOUND } from "./singleFileWords";

interface FileViewProps {
  tab: ArchiveTab;
  player: SoundPlayer;
  onOpenEditor(sound: SoundRow): void;
}

/**
 * Show the tab of a single sound file: the Details of its one sound in a
 * centered column.
 *
 * The Details match the sound's kind and leave out the settings that only an
 * archive has, like the sound's player and groups. onOpenEditor opens a
 * sequence in its editor.
 */
export function FileView({ tab, player, onOpenEditor }: FileViewProps): ReactElement {
  const [row, setRow] = useState<SoundRow | null>(null);
  const [error, setError] = useInlineError();
  const { id, editRevision } = tab;

  useViewStatus(id, {
    selection: row && { id: null, name: row.name },
    counts: tab.file ? fileCounts(tab.file) : [],
    ...FILE_HINTS,
  });

  // The row loads again after every edit. Undo and Replace audio can change
  // the row, and even whether the file has a sound at all.
  useEffect(() => {
    let live = true;

    void getSoundRow(id, 0).then(
      found => {
        if (!live) {
          return;
        }

        setRow(found);
        setError(found ? "" : NO_SOUND);
      },
      (reason: unknown) => {
        if (live) {
          setError(reason);
        }
      },
    );

    return () => {
      live = false;
    };
  }, [id, editRevision]);

  return (
    <div className={styles.view}>
      <div className={styles.column}>
        <FileSound tab={tab} row={row} error={error} player={player} onOpenEditor={onOpenEditor} />
      </div>
    </div>
  );
}

interface FileSoundProps extends FileViewProps {
  row: SoundRow | null;
  error: InlineError | null;
}

// The Details that match the kind of the file's sound, or why it can't show.
function FileSound({ tab, row, error, player, onOpenEditor }: FileSoundProps): ReactElement {
  if (error) {
    return (
      <div className={styles.problem} role="alert">
        <p>{error.message}</p>
        <ErrorDetails details={error.details} />
      </div>
    );
  }

  if (!row) {
    return (
      <p className={styles.loading} role="status">
        Loading…
      </p>
    );
  }

  if (row.sound_type === "STRM") {
    return <StreamInspector key={row.sound_id} archive={tab} sound={row} player={player} />;
  }

  if (row.sound_type === "WAVE") {
    return <WaveInspector key={row.sound_id} archive={tab} sound={row} player={player} />;
  }

  return (
    <SequenceInspector key={row.sound_id} archive={tab} sound={row} player={player} onOpen={() => onOpenEditor(row)} />
  );
}
