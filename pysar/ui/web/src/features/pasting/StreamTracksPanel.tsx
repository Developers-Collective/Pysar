import { type CSSProperties, useContext, useEffect } from "react";
import type { PastePlan, PasteSoundPlan } from "../../../shared/pasting";
import { ChevronRightIcon, CycleIcon, TracksIcon, WarningIcon } from "../../ui/icons";
import { LoopNote } from "./LoopNote";
import type { SoundChoice } from "./pasteChoices";
import type { LayoutAction } from "./pasteSheetModel";
import { loadingTracksLabel, TRACKS_FAILED } from "./pasteWords";
import styles from "./StreamTracksPanel.module.css";
import { fittedLayout, isAllInOne, layoutProblem, streamTrackLimit } from "./streamLayout";
import { layoutSummary } from "./streamLayoutWords";
import { Layout } from "./TrackLayout";
import { type PanelProps, SheetTracksContext, useTracksEntry } from "./trackPanelContext";

interface LineProps {
  plan: PastePlan;
  sound: PasteSoundPlan;
  choice: SoundChoice;
  open: boolean;
  panelId: string;

  /** Fetch tracks before the panel opens, to show the loop in the row. */
  prefetch: boolean;

  /** False while pasting. */
  editable: boolean;
  onToggle(): void;
  dispatch(action: LayoutAction): void;
}

/**
 * The Tracks toggle and loop note in a sequence-to-stream row.
 *
 * Fresh tracks arrive when the source sequence changed. The line then refits
 * the chosen layout. The paste never names a track that the sequence no
 * longer has.
 */
export function TracksLine({ plan, sound, choice, open, panelId, prefetch, editable, onToggle, dispatch }: LineProps) {
  const entry = useTracksEntry(sound, prefetch || open);
  const tracks = entry?.status === "ready" ? entry.tracks : null;
  const limit = streamTrackLimit(plan);
  const layout = choice.layout ?? null;
  const soundId = sound.soundId;
  useEffect(() => {
    if (!tracks || !layout || !editable) {
      return;
    }

    const fitted = fittedLayout(layout, tracks.tracks, limit);
    if (fitted !== layout) {
      dispatch({ type: "layout", soundId, layout: isAllInOne(fitted) ? null : fitted });
    }
  }, [tracks, layout, limit, editable, soundId, dispatch]);
  const summary = layoutSummary(layout, tracks?.tracks ?? null, limit, plan.target.platform);
  const problem = layoutProblem(layout, limit);
  return (
    <div className={styles.line}>
      <button
        type="button"
        className={styles.toggle}
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        data-problem={problem ? "" : undefined}
        data-changed={!isAllInOne(layout) || undefined}
        onClick={onToggle}
      >
        <TracksIcon className={styles.mixer} />
        <span className={styles.toggleLabel}>Tracks</span>
        <span className={styles.toggleSummary}>{summary}</span>
        {problem && <WarningIcon className={styles.toggleWarning} />}
        <ChevronRightIcon className={styles.chevron} />
      </button>
      {tracks ? (
        <LoopNote tracks={tracks} className={styles.rowLoop} />
      ) : entry?.status === "loading" ? (
        <span className={styles.loopPending} aria-hidden="true" />
      ) : entry?.status === "error" ? (
        <span className={styles.rowLoop} data-error="" title={entry.message}>
          <CycleIcon className={styles.loopIcon} />
          Loop unavailable
        </span>
      ) : null}
    </div>
  );
}

/**
 * The track layout panel under a sequence-to-stream row. Fetches tracks on
 * first open.
 */
export function StreamTracksPanel({ id, plan, sound, choice, editable, dispatch }: PanelProps) {
  const store = useContext(SheetTracksContext)?.store ?? null;
  const entry = useTracksEntry(sound, true, true);
  if (!entry || entry.status === "loading") {
    return (
      <div
        id={id}
        className={styles.panel}
        role="status"
        aria-busy="true"
        aria-label={loadingTracksLabel(sound.name)}
        data-loading=""
      >
        {[0.72, 0.55, 0.64].map((width, index) => (
          <span
            key={index}
            className={styles.shimmer}
            style={{ "--width": width, "--order": index } as CSSProperties}
          />
        ))}
      </div>
    );
  }
  if (entry.status === "error") {
    return (
      <div id={id} className={styles.panel} data-error="">
        <p className={styles.panelError} role="alert">
          <WarningIcon className={styles.noteIcon} />
          <span>
            {TRACKS_FAILED}
            {entry.message}
          </span>
        </p>
        <button type="button" className={styles.again} onClick={() => store?.retry(sound.soundId, sound.name)}>
          Retry
        </button>
      </div>
    );
  }
  return (
    <Layout
      id={id}
      plan={plan}
      sound={sound}
      choice={choice}
      tracks={entry.tracks}
      editable={editable}
      dispatch={dispatch}
    />
  );
}
