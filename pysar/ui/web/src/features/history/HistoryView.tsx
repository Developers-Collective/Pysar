// Version control view: the file's versions and branches, then the edits
// made since opening as a timeline with the newest first. Clicking an edit
// undoes or redoes up to it as one step. The list of sounds changed since the
// last save sits beside the edits in a wide window and below them in a narrow
// one.

import { type KeyboardEvent, type ReactElement, useRef, useState } from "react";
import type { EditHistory } from "../../../shared/sidebar";
import { jumpToHistory } from "../../core/workspace/archiveHost";
import { historyQuery, useHistory } from "../../core/workspace/sidebarData";
import type { ArchiveTab } from "../../core/workspace/useArchiveTabs";
import { useViewStatus } from "../../core/workspace/viewStatus";
import { ExportIcon, HistoryIcon, PencilIcon, SavedIcon } from "../../ui/icons";
import { ErrorDetails, useInlineError } from "../../ui/notify/ErrorDetails";
import {
  EmptyState,
  moveBetweenRows,
  SectionHeading,
  TypePill,
  useShowSound,
  ViewHeader,
} from "../../ui/panel/PanelParts";
import panel from "../../ui/panel/panel.module.css";
import { choosePatch, exportPatch } from "../patches/patchRequests";
import styles from "./HistoryView.module.css";
import { type HistoryRow, historyRows, historySummary, jumpHint, stepKey } from "./historyModel";
import {
  ADDED_TITLE,
  changedCount,
  editCounts,
  HISTORY_HINTS,
  loadFailed,
  moreCount,
  NO_CHANGED_SOUNDS,
  NO_EDITS,
  SAVED_GONE,
} from "./historyWords";
import { VersionGraph } from "./VersionGraph";

interface HistoryViewProps {
  archive: ArchiveTab;
}

/**
 * Show the Version control view of an archive: its versions, its edits and
 * the sounds changed since the last save.
 */
export function HistoryView({ archive }: HistoryViewProps): ReactElement {
  const { value: history, error } = useHistory(archive.id);
  const showSound = useShowSound(archive.id);
  const headingId = `history-${archive.id}`;
  const editsId = `edits-${archive.id}`;

  useViewStatus(archive.id, { selection: null, counts: history ? editCounts(history) : [], ...HISTORY_HINTS });

  // Exported patches start from the original file. Archives inside a ROM do
  // not have one yet.
  const patchActions = (
    <>
      <button type="button" className={panel.button} data-small="" onClick={() => choosePatch(archive.id)}>
        Apply patch…
      </button>
      {!archive.inner && (
        <button type="button" className={panel.button} data-small="" onClick={() => exportPatch(archive.id)}>
          <ExportIcon />
          Export patch…
        </button>
      )}
    </>
  );

  const header = (
    <ViewHeader
      id={headingId}
      title="Version control"
      count={history ? historySummary(history) : null}
      archive={archive}
      actions={patchActions}
    />
  );

  if (history === undefined || history === null) {
    return (
      <section className={panel.view} aria-labelledby={headingId}>
        {header}
        <div className={panel.body}>
          <HistoryPlaceholder missing={history === null} error={error} />
        </div>
      </section>
    );
  }

  return (
    <section className={panel.view} aria-labelledby={headingId}>
      {header}
      <div className={panel.body}>
        <div className={styles.layout} data-changed={history.dirty || undefined}>
          <div className={styles.timelineColumn}>
            <VersionGraph archive={archive} edits={history.current} />
            <section className={styles.edits} aria-labelledby={editsId}>
              <SectionHeading id={editsId} title="Edits" count={history.steps.length || null} />
              {history.steps.length ? (
                <EditList archiveId={archive.id} history={history} />
              ) : (
                <p className={panel.status}>{NO_EDITS}</p>
              )}
            </section>
          </div>
          {history.dirty && <Changed id={`changed-${archive.id}`} history={history} onShow={showSound} />}
        </div>
      </div>
    </section>
  );
}

/** Say that the edit history is missing, failed to load or is loading. */
function HistoryPlaceholder({ missing, error }: { missing: boolean; error: string | null }): ReactElement {
  if (missing) {
    return <EmptyState icon={<HistoryIcon />} title="No edit history" />;
  }

  if (error) {
    return (
      <p className={panel.status} data-error="">
        {loadFailed(error)}
      </p>
    );
  }

  return <Loading />;
}

function Loading(): ReactElement {
  return (
    <p className={panel.status} role="status">
      Loading…
    </p>
  );
}

interface EditListProps {
  archiveId: string;
  history: EditHistory;
}

/**
 * List the archive's edits as a timeline, the newest first, down to the
 * archive as opened. Clicking an edit undoes or redoes up to it as one step.
 * Up, Down, Home and End move between the edits.
 */
function EditList({ archiveId, history }: EditListProps): ReactElement {
  const [jumping, setJumping] = useState(false);
  const [failure, setFailure] = useInlineError();
  const [focused, setFocused] = useState<number | null>(null);
  const list = useRef<HTMLOListElement>(null);

  // jumping is kept in a ref too. The second click of a double click arrives
  // before the jumping state updates.
  const jumpingNow = useRef(false);

  const rows = historyRows(history);
  const at = rows.findIndex(row => row.state === "current");
  const tabStop = focused !== null && focused < rows.length ? focused : Math.max(0, at);

  async function jump(row: HistoryRow): Promise<void> {
    if (jumpingNow.current || row.position === history.current) {
      return;
    }

    jumpingNow.current = true;
    setJumping(true);
    setFailure("");
    try {
      const answer = await jumpToHistory(archiveId, row.position, history.revision);
      if (answer.history) {
        historyQuery.set(archiveId, answer.history);
      } else {
        setFailure(answer);
        historyQuery.refresh(archiveId);
      }
    } catch (reason) {
      setFailure(reason);
    } finally {
      jumpingNow.current = false;
      setJumping(false);
    }
  }

  function keyDown(event: KeyboardEvent<HTMLOListElement>): void {
    const next = stepKey(event.key, tabStop, rows.length);
    if (next === null || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) {
      return;
    }

    event.preventDefault();
    setFocused(next);

    const button = list.current?.querySelectorAll<HTMLButtonElement>("button")[next];
    button?.focus();
    button?.scrollIntoView({ block: "nearest" });
  }

  return (
    <>
      <ol ref={list} className={styles.timeline} aria-label="Edits" aria-busy={jumping} onKeyDown={keyDown}>
        {rows.map((row, index) => (
          <EditRow
            key={row.position}
            row={row}
            hint={jumpHint(history.current, row.position)}
            tabbable={index === tabStop}
            jumping={jumping}
            onFocus={() => setFocused(index)}
            onJump={() => {
              void jump(row);
            }}
          />
        ))}
      </ol>
      {history.saved === null && history.dirty && <p className={panel.status}>{SAVED_GONE}</p>}
      {failure && (
        <div className={panel.status} data-error="" role="alert">
          <p>{failure.message}</p>
          <ErrorDetails details={failure.details} />
        </div>
      )}
    </>
  );
}

interface EditRowProps {
  row: HistoryRow;

  /** What clicking the row does, like "Undo 2 edits". Null when current. */
  hint: string | null;

  /** Whether Tab stops on this row. Only one row of the list takes the Tab. */
  tabbable: boolean;
  jumping: boolean;
  onFocus(): void;
  onJump(): void;
}

/** Show one edit, or the archive as opened, as a step of the timeline. */
function EditRow({ row, hint, tabbable, jumping, onFocus, onJump }: EditRowProps): ReactElement {
  const current = row.state === "current";

  return (
    <li className={styles.step} data-state={row.state} data-base={row.base || undefined}>
      <span className={styles.dot} aria-hidden="true" />
      <button
        type="button"
        className={styles.stepButton}
        tabIndex={tabbable ? 0 : -1}
        aria-disabled={jumping || undefined}
        aria-current={current ? "step" : undefined}
        onFocus={onFocus}
        onClick={onJump}
      >
        <span className={styles.label}>{row.label}</span>
        {row.detail && (
          <span className={styles.detail} title={row.detail}>
            {row.detail}
          </span>
        )}
        {row.state === "undone" && <span className={styles.undone}>Undone</span>}
        <span className={styles.marks}>
          {hint && (
            <span className={styles.hint} aria-hidden="true">
              {hint}
            </span>
          )}
          {current && <span className={`${panel.pill} ${styles.current}`}>Current</span>}
          {row.saved && (
            <span className={`${panel.pill} ${styles.saved}`}>
              <SavedIcon />
              Saved
            </span>
          )}
        </span>
      </button>
    </li>
  );
}

interface ChangedProps {
  id: string;
  history: EditHistory;

  /** Null when the view can't show sounds. */
  onShow: ((soundId: number) => void) | null;
}

/**
 * List the sounds changed since the last save. While the host is still
 * finding them, the list shows a loading label below the sounds found so far.
 */
function Changed({ id, history, onShow }: ChangedProps): ReactElement {
  const { sounds, total, complete } = history.changed;
  const more = total - sounds.length;
  const list = useRef<HTMLUListElement>(null);

  return (
    <section className={styles.changed} aria-labelledby={id}>
      <SectionHeading
        id={id}
        icon={<PencilIcon />}
        title="Changed sounds"
        count={total ? changedCount(total, complete) : null}
      />
      {sounds.length ? (
        <ul ref={list} className={panel.card} onKeyDown={event => moveBetweenRows(event, list.current, "[data-row]")}>
          {sounds.map((sound, index) => (
            <li key={sound.soundId} className={panel.cardRow}>
              <button
                type="button"
                className={`${panel.rowButton} ${styles.sound}`}
                data-row=""
                tabIndex={index === 0 ? 0 : -1}
                disabled={!onShow}
                onClick={() => onShow?.(sound.soundId)}
              >
                <span className={panel.id}>{sound.soundId}</span>
                <span className={styles.soundName}>
                  <span className={panel.name}>{sound.name}</span>
                  {sound.added && (
                    <span className={`${panel.pill} ${styles.added}`} title={ADDED_TITLE}>
                      A
                    </span>
                  )}
                </span>
                <TypePill type={sound.soundType} />
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className={panel.status} role="status">
          {complete ? NO_CHANGED_SOUNDS : "Loading…"}
        </p>
      )}
      {more > 0 && <p className={panel.status}>{moreCount(more)}</p>}
      {sounds.length > 0 && !complete && <Loading />}
    </section>
  );
}
