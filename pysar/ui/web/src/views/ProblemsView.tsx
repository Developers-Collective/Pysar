import { useContext, useRef, useState, type ReactNode } from "react";
import { BrokenFileIcon, CheckCircleIcon, ErrorIcon, FindFilesIcon, MemoryIcon, MissingFileIcon, SlashCircleIcon, SmallChevronRightIcon } from "../icons";
import type { ArchiveTab } from "../shell/useArchiveTabs";
import type { ArchiveProblem, ProblemKind } from "../../shared/sidebar";
import { SoundPlayerContext } from "../sounds/playerContext";
import { groupProblems, KIND_TITLES, problemCount, problemKey, rowsShown, GROUP_ROWS, type ProblemGroup } from "../sidebar/problemsModel";
import { problemsQuery, useProblems } from "../sidebar/sidebarData";
import { errorMessage } from "../common";
import { EmptyState, moveBetweenRows, TypePill, useShowSound, ViewHeader } from "../sidebar/PanelParts";
import panel from "../sidebar/panel.module.css";
import styles from "./ProblemsView.module.css";

// Problems view: what the host found wrong with the archive (archives/problems.py), grouped by
// kind with the worst first (problemsModel.ts). Missing stream files can be located one by one
// or by folder, like in MissingStreamNotice. Info-only groups start folded.
//
// Per-sound problems arrive as the sound list works out its state icons. The view fills in
// over time.
const ICONS: Record<ProblemKind, ReactNode> = {
  unsaveable: <ErrorIcon />, memory: <MemoryIcon />, missingStream: <MissingFileIcon />, unreadable: <BrokenFileIcon />, empty: <SlashCircleIcon />,
};

// The checklist shown when nothing was found
const CHECKS: { kind: ProblemKind; text: string; platform?: string }[] = [
  { kind: "unsaveable", text: "No save errors found" },
  { kind: "memory", text: "No memory growth", platform: "DS" },
  { kind: "missingStream", text: "No missing stream files" },
  { kind: "unreadable", text: "No unreadable sounds" },
  { kind: "empty", text: "No empty sounds" },
];

// The unsaveable check's text for a read-only archive. Those aren't saved at all.
const READ_ONLY_CHECK = "No archive errors found. Saving is unavailable.";

export interface ProblemsViewProps { archive: ArchiveTab }

export function ProblemsView({ archive }: ProblemsViewProps) {
  const { value: answer, error } = useProblems(archive.id);
  const showSound = useShowSound(archive.id);
  const player = useContext(SoundPlayerContext);
  // Rows asked for per kind (GROUP_ROWS by default), and each kind's fold state
  const [shown, setShown] = useState<Partial<Record<ProblemKind, number>>>({});
  const [open, setOpen] = useState<Partial<Record<ProblemKind, boolean>>>({});
  const [locating, setLocating] = useState(false);
  const [note, setNote] = useState<{ text: string; error: boolean } | null>(null);
  const body = useRef<HTMLDivElement>(null);
  const headingId = `problems-${archive.id}`;

  const counted = problemCount(answer);
  const header = <ViewHeader id={headingId} title="Problems" archive={archive}
    count={counted ?? (answer && !answer.complete ? "Checking…" : null)} />;
  if (answer === undefined || answer === null) {
    return <section className={panel.view} aria-labelledby={headingId}>{header}<div className={panel.body}>
      {answer === null ? <EmptyState icon={<CheckCircleIcon />} title="Checks unavailable" />
        : error ? <p className={panel.status} data-error="">Couldn't check the archive: {error}</p>
          : <p className={panel.status} role="status">Loading…</p>}
    </div></section>;
  }

  /** Locates one missing stream file, or all of them in a folder for a null soundId */
  async function locate(soundId: number | null) {
    if (locating) return;
    setLocating(true);
    setNote(null);
    try {
      const mode = soundId === null ? "folder" : "file";
      const result = player ? await player.findStreams(archive.id, soundId, mode)
        : await window.desktop.locatePreviewStream(archive.id, soundId, mode);
      if (result === null) return;
      if (result !== true && "error" in result) { setNote({ text: result.error, error: true }); return; }
      if (result !== true) setNote({ text: `Found ${result.matched} of ${result.total} missing stream files.` +
        (result.ambiguous ? ` ${result.ambiguous} fit several files of the same name: locate those one by one.` : ""), error: false });
      problemsQuery.refresh(archive.id);
    } catch (reason) {
      setNote({ text: errorMessage(reason), error: true });
    } finally {
      setLocating(false);
    }
  }

  const groups = groupProblems(answer.problems);
  // Nothing worth a badge. The checklist goes above any info-only groups.
  const clean = answer.complete && counted === 0;
  const found = new Set(groups.map(group => group.kind));
  const checks = CHECKS.filter(check => (!check.platform || check.platform === archive.platform) && !found.has(check.kind))
    .map(check => check.kind === "unsaveable" && archive.readOnly ? { ...check, text: READ_ONLY_CHECK } : check);
  return <section className={panel.view} aria-labelledby={headingId} aria-busy={!answer.complete}>
    {header}
    <div ref={body} className={panel.body} onKeyDown={event => moveBetweenRows(event, body.current, "[data-row]")}>
      {clean && <EmptyState icon={<CheckCircleIcon />} tone="good" title="No problems found" compact={groups.length > 0}>
        <ul className={panel.checks}>{checks.map(check => <li key={check.kind}><CheckCircleIcon />{check.text}</li>)}</ul>
      </EmptyState>}
      {!groups.length && !answer.complete && <p className={panel.status} role="status">Loading…</p>}
      {groups.map(group => <Group key={group.kind} group={group} open={open[group.kind] ?? group.severity !== "info"}
        onToggle={() => setOpen(old => ({ ...old, [group.kind]: !(old[group.kind] ?? group.severity !== "info") }))}
        shown={shown[group.kind]} onShowMore={() => setShown(old => ({ ...old, [group.kind]: (old[group.kind] ?? GROUP_ROWS) + GROUP_ROWS * 4 }))}
        onShow={showSound} onLocate={locate} locating={locating} />)}
      {note && <p className={panel.status} data-error={note.error || undefined} role={note.error ? "alert" : "status"}>{note.text}</p>}
      {groups.length > 0 && !answer.complete && <p className={panel.status} role="status">
        Loading…</p>}
    </div>
  </section>;
}

function Group({ group, open, onToggle, shown, onShowMore, onShow, onLocate, locating }: {
  group: ProblemGroup; open: boolean; onToggle(): void; shown: number | undefined; onShowMore(): void; onShow: ((soundId: number) => void) | null;
  onLocate(soundId: number | null): void; locating: boolean;
}) {
  const { title, hint } = KIND_TITLES[group.kind] ?? { title: group.kind, hint: "" };
  const count = rowsShown(group, shown);
  const rowsId = `problems-${group.kind}-rows`;
  return <section className={styles.group} data-severity={group.severity} aria-label={title}>
    <div className={styles.heading}>
      <button type="button" className={styles.toggle} data-row="" aria-expanded={open} aria-controls={rowsId} onClick={onToggle}>
        <SmallChevronRightIcon className={styles.chevron} />
        <span className={styles.kindIcon} data-severity={group.severity}>{ICONS[group.kind] ?? <ErrorIcon />}</span>
        <span className={styles.title}>{title}</span>
        <span className={panel.count}>{group.problems.length.toLocaleString("en-US")}</span>
        {hint && <span className={styles.hint}>{hint}</span>}
      </button>
      {group.kind === "missingStream" && <button type="button" className={panel.button} data-small="" disabled={locating}
        title="Find the missing stream files in a folder and its subfolders, to play them. The archive keeps its paths."
        onClick={() => onLocate(null)}><FindFilesIcon />Search folder…</button>}
    </div>
    {open && <>
      <ul id={rowsId} className={panel.card}>
        {group.problems.slice(0, count).map((problem, index) => <Problem key={problemKey(problem, index)} problem={problem} onShow={onShow}
          onLocate={onLocate} locating={locating} />)}
      </ul>
      {count < group.problems.length && <button type="button" className={panel.more} onClick={onShowMore}>
        Show {Math.min(group.problems.length - count, GROUP_ROWS * 4).toLocaleString("en-US")} more of {group.problems.length.toLocaleString("en-US")}</button>}
    </>}
  </section>;
}

function Problem({ problem, onShow, onLocate, locating }: {
  problem: ArchiveProblem; onShow: ((soundId: number) => void) | null; onLocate(soundId: number | null): void; locating: boolean;
}) {
  const soundId = problem.soundId;
  const action = problem.kind === "missingStream" && soundId !== undefined && <button type="button" className={panel.button} data-small="" disabled={locating}
    title={`Choose the file for ${problem.path ?? "this stream"}. It plays until this tab closes; the archive keeps its path.`}
    aria-label={`Locate the stream file of ${problem.soundName}`} onClick={() => onLocate(soundId)}>Locate…</button>;
  if (soundId === undefined) {
    return <li className={`${panel.cardRow} ${styles.problem}`} data-alone="">
      <div className={styles.alone}>
        <span className={styles.kindIcon} data-severity={problem.severity}>{ICONS[problem.kind] ?? <ErrorIcon />}</span>
        <span className={styles.only}>{problem.message}</span>
      </div>
    </li>;
  }
  return <li className={`${panel.cardRow} ${styles.problem}`}>
    <button type="button" className={`${panel.rowButton} ${styles.sound}`} data-row="" disabled={!onShow}
      onClick={() => onShow?.(soundId)}>
      <span className={panel.id}>{soundId}</span>
      <span className={`${panel.name} ${styles.soundName}`}>{problem.soundName}</span>
      <span className={styles.type}><TypePill type={problem.soundType} /></span>
      <span className={styles.message} title={problem.message}>{problem.message}</span>
    </button>
    {action && <span className={styles.action}>{action}</span>}
  </li>;
}
