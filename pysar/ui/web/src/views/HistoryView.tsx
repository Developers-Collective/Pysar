import { useRef, useState, type KeyboardEvent } from "react";
import { ExportIcon, HistoryIcon, PencilIcon, SavedIcon } from "../icons";
import type { ArchiveTab } from "../shell/useArchiveTabs";
import type { EditHistory } from "../../shared/sidebar";
import { historyRows, historySummary, jumpHint, stepKey, type HistoryRow } from "../sidebar/historyModel";
import { choosePatch, exportPatch } from "./patchRequests";
import { VersionGraph } from "./VersionGraph";
import { historyQuery, useHistory } from "../sidebar/sidebarData";
import { errorMessage } from "../common";
import { EmptyState, moveBetweenRows, SectionHeading, TypePill, useShowSound, ViewHeader } from "../sidebar/PanelParts";
import panel from "../sidebar/panel.module.css";
import styles from "./HistoryView.module.css";

// Version control view: the file's versions and branches (VersionGraph.tsx), then the unsaved edits as a timeline, the newest
// first (historyModel.ts). Clicking an edit undoes or redoes up to it as one step (desktop.jumpToHistory). The sounds
// changed since the last save list beside them in a wide window and below them in a narrow one.
export interface HistoryViewProps { archive: ArchiveTab }

export function HistoryView({ archive }: HistoryViewProps) {
  const { value: history, error } = useHistory(archive.id);
  const [jumping, setJumping] = useState(false);
  // A ref too: a double click's second click arrives before the jumping state updates
  const jumpingNow = useRef(false);
  const [failure, setFailure] = useState("");
  const [focused, setFocused] = useState<number | null>(null);
  const list = useRef<HTMLOListElement>(null);
  const showSound = useShowSound(archive.id);
  const headingId = `history-${archive.id}`;

  // An exported patch starts from the file's original, which archives inside a ROM don't have yet
  const patchActions = <>
    <button type="button" className={panel.button} data-small="" onClick={() => choosePatch(archive.id)}>Apply patch…</button>
    {!archive.inner && <button type="button" className={panel.button} data-small="" onClick={() => exportPatch(archive.id)}>
      <ExportIcon />Export patch…</button>}
  </>;
  const header = <ViewHeader id={headingId} title="Version control" count={history ? historySummary(history) : null} archive={archive}
    actions={patchActions} />;
  if (history === undefined || history === null) {
    return <section className={panel.view} aria-labelledby={headingId}>{header}<div className={panel.body}>
      {history === null ? <EmptyState icon={<HistoryIcon />} title="No edit history" />
        : error ? <p className={panel.status} data-error="">Couldn't load edits. {error}</p>
          : <p className={panel.status} role="status">Loading…</p>}
    </div></section>;
  }

  const rows = historyRows(history);
  const at = rows.findIndex(row => row.state === "current");
  const tabStop = focused !== null && focused < rows.length ? focused : Math.max(0, at);

  async function jump(row: HistoryRow, current: EditHistory) {
    if (jumpingNow.current || row.position === current.current) return;
    jumpingNow.current = true;
    setJumping(true);
    setFailure("");
    try {
      const answer = await window.desktop.jumpToHistory(archive.id, row.position, current.revision);
      if (answer.history) historyQuery.set(archive.id, answer.history);
      else {
        setFailure(answer.error);
        historyQuery.refresh(archive.id);
      }
    } catch (reason) {
      setFailure(errorMessage(reason));
    } finally {
      jumpingNow.current = false;
      setJumping(false);
    }
  }

  function keyDown(event: KeyboardEvent<HTMLOListElement>) {
    const next = stepKey(event.key, tabStop, rows.length);
    if (next === null || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    event.preventDefault();
    setFocused(next);
    const button = list.current?.querySelectorAll<HTMLButtonElement>("button")[next];
    button?.focus();
    button?.scrollIntoView({ block: "nearest" });
  }

  return <section className={panel.view} aria-labelledby={headingId}>
    {header}
    <div className={panel.body}>
      <div className={styles.layout} data-changed={history.dirty || undefined}>
          <div className={styles.timelineColumn}>
            <VersionGraph archive={archive} edits={history.current} />
            <section className={styles.edits} aria-labelledby={`edits-${archive.id}`}>
            <SectionHeading id={`edits-${archive.id}`} title="Edits" count={history.steps.length || null} />
            {!history.steps.length ? <p className={panel.status}>No edits yet.</p> : <>
            <ol ref={list} className={styles.timeline} aria-label="Edits" aria-busy={jumping} onKeyDown={keyDown}>
              {rows.map((row, index) => {
                const hint = jumpHint(history.current, row.position);
                return <li key={row.position} className={styles.step} data-state={row.state} data-base={row.base || undefined}>
                  <span className={styles.dot} aria-hidden="true" />
                  <button type="button" className={styles.stepButton} tabIndex={index === tabStop ? 0 : -1} aria-disabled={jumping || undefined}
                    aria-current={row.state === "current" ? "step" : undefined}
                    onFocus={() => setFocused(index)} onClick={() => { void jump(row, history); }}>
                    <span className={styles.label}>{row.label}</span>
                    {row.detail && <span className={styles.detail} title={row.detail}>{row.detail}</span>}
                    {row.state === "undone" && <span className={styles.undone}>Undone</span>}
                    <span className={styles.marks}>
                      {hint && <span className={styles.hint} aria-hidden="true">{hint}</span>}
                      {row.state === "current" && <span className={`${panel.pill} ${styles.current}`}>Current</span>}
                      {row.saved && <span className={`${panel.pill} ${styles.saved}`}><SavedIcon />Saved</span>}
                    </span>
                  </button>
                </li>;
              })}
            </ol>
            {history.saved === null && history.dirty && <p className={panel.status}>The saved state is no longer in the edits.</p>}
            {failure && <p className={panel.status} data-error="" role="alert">{failure}</p>}
            </>}
            </section>
          </div>
          {history.dirty && <Changed id={`changed-${archive.id}`} history={history} onShow={showSound} />}
        </div>
    </div>
  </section>;
}

/** Sounds changed since the last save, as far as the host knows yet */
function Changed({ id, history, onShow }: { id: string; history: EditHistory; onShow: ((soundId: number) => void) | null }) {
  const { sounds, total, complete } = history.changed;
  const more = total - sounds.length;
  const list = useRef<HTMLUListElement>(null);
  return <section className={styles.changed} aria-labelledby={id}>
    <SectionHeading id={id} icon={<PencilIcon />} title="Changed sounds" count={total ? `${total.toLocaleString("en-US")}${complete ? "" : "+"}` : null} />
    {sounds.length ? <ul ref={list} className={panel.card} onKeyDown={event => moveBetweenRows(event, list.current, "[data-row]")}>
      {sounds.map((sound, index) => <li key={sound.soundId} className={panel.cardRow}>
        <button type="button" className={`${panel.rowButton} ${styles.sound}`} data-row="" tabIndex={index === 0 ? 0 : -1} disabled={!onShow}
          onClick={() => onShow?.(sound.soundId)}>
          <span className={panel.id}>{sound.soundId}</span>
          <span className={styles.soundName}><span className={panel.name}>{sound.name}</span>
            {sound.added && <span className={`${panel.pill} ${styles.added}`}>New</span>}</span>
          <TypePill type={sound.soundType} />
        </button>
      </li>)}
    </ul> : <p className={panel.status} role="status">{complete ? "No sounds changed." : "Loading…"}</p>}
    {more > 0 && <p className={panel.status}>{more.toLocaleString("en-US")} more</p>}
    {sounds.length > 0 && !complete && <p className={panel.status} role="status">Loading…</p>}
  </section>;
}
