import type { SequenceTracks } from "../../../shared/pasting";
import { CycleIcon } from "../../ui/icons";
import { loopTime, SEQUENCE_LOOP_HINT, sequenceLoopText } from "./loopText";
import { loopBackTitle, noLoopTitle } from "./pasteWords";
import styles from "./StreamTracksPanel.module.css";

/** Explain how the sequence loop maps to the resulting stream. */
export function LoopNote({ tracks, className }: { tracks: SequenceTracks; className: string | undefined }) {
  const { loop } = tracks;
  const title = loop
    ? loopBackTitle(SEQUENCE_LOOP_HINT, loopTime(loop.end), loopTime(loop.start))
    : noLoopTitle(loopTime(tracks.duration));
  return (
    <span className={className} data-loops={loop !== null || undefined} title={title}>
      <CycleIcon className={styles.loopIcon} />
      {sequenceLoopText(tracks)}
    </span>
  );
}
