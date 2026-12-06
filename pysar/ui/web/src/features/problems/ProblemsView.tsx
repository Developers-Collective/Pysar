// Show archive problems grouped by kind with the worst first. Missing files
// can be located one at a time or by folder. Stream files appear with their
// sound. Other missing files stand alone because many sounds share them.
// Informational groups start folded.
//
// Per-sound problems arrive as the sound list works out its state icons. The
// view fills in over time.

import { type ReactElement, type ReactNode, useContext, useRef, useState } from "react";
import type { FileSearchResult } from "../../../shared/playback";
import type { ArchiveProblem, ProblemKind } from "../../../shared/sidebar";
import { errorMessage } from "../../core/common";
import { count, fileKind } from "../../core/wording/words";
import { locateMissingFile } from "../../core/workspace/archiveHost";
import { problemCount, problemsQuery, useProblems } from "../../core/workspace/sidebarData";
import type { ArchiveTab } from "../../core/workspace/useArchiveTabs";
import { useViewStatus } from "../../core/workspace/viewStatus";
import {
  BrokenFileIcon,
  CheckCircleIcon,
  ErrorIcon,
  FindFilesIcon,
  MemoryIcon,
  MissingFileIcon,
  SlashCircleIcon,
  SmallChevronRightIcon,
} from "../../ui/icons";
import { EmptyState, moveBetweenRows, TypePill, useShowSound, ViewHeader } from "../../ui/panel/PanelParts";
import panel from "../../ui/panel/panel.module.css";
import { findResult } from "../missingFiles/missingFiles";
import { SoundPlayerContext } from "../player/playerContext";
import type { SoundPlayer } from "../player/SoundPlayer";
import styles from "./ProblemsView.module.css";
import {
  GROUP_ROWS,
  groupProblems,
  groupTitle,
  KIND_TITLES,
  MORE_ROWS,
  type ProblemGroup,
  passedChecks,
  problemGroupCounts,
  problemKey,
  rowsShown,
  startsOpen,
} from "./problemsModel";
import {
  CHECKING,
  checkFailed,
  locateLabel,
  locateTitle,
  PROBLEM_HINTS,
  problemCounts,
  SEARCH_FOLDER_TITLE,
  showMoreOf,
} from "./problemsWords";

const ICONS: Record<ProblemKind, ReactNode> = {
  unsaveable: <ErrorIcon />,
  memory: <MemoryIcon />,
  missingFile: <MissingFileIcon />,
  unreadable: <BrokenFileIcon />,
  empty: <SlashCircleIcon />,
};

interface ProblemsViewProps {
  archive: ArchiveTab;
}

/**
 * Show the archive's problems, grouped by kind. A problem's row shows its
 * sound, and a missing file can be located from its row.
 */
export function ProblemsView({ archive }: ProblemsViewProps): ReactElement {
  const { value: answer, error } = useProblems(archive.id);
  const showSound = useShowSound(archive.id);
  const { locating, note, locate } = useLocate(archive.id);
  const body = useRef<HTMLDivElement>(null);
  const headingId = `problems-${archive.id}`;

  useViewStatus(archive.id, {
    selection: null,
    counts: answer ? problemCounts(problemGroupCounts(answer, true), answer.complete) : [],
    ...PROBLEM_HINTS,
  });

  const counted = problemCount(answer);
  const checking = answer && !answer.complete ? CHECKING : null;
  const header = <ViewHeader id={headingId} title="Problems" archive={archive} count={counted ?? checking} />;

  if (answer === undefined || answer === null) {
    return (
      <section className={panel.view} aria-labelledby={headingId}>
        {header}
        <div className={panel.body}>
          <ProblemsPlaceholder unavailable={answer === null} error={error} />
        </div>
      </section>
    );
  }

  const groups = groupProblems(answer.problems);
  const loading = !answer.complete;

  // clean means nothing worth a badge was found. The checklist then shows
  // above any info-only groups.
  const clean = answer.complete && counted === 0;

  return (
    <section className={panel.view} aria-labelledby={headingId} aria-busy={loading}>
      {header}
      <div ref={body} className={panel.body} onKeyDown={event => moveBetweenRows(event, body.current, "[data-row]")}>
        {clean && (
          <EmptyState icon={<CheckCircleIcon />} tone="good" title="No problems found" compact={groups.length > 0}>
            <ul className={panel.checks}>
              {passedChecks(groups, archive).map(check => (
                <li key={check.kind}>
                  <CheckCircleIcon />
                  {check.text}
                </li>
              ))}
            </ul>
          </EmptyState>
        )}
        {loading && !groups.length && <Loading />}
        {groups.map(group => (
          <Group key={group.kind} group={group} locating={locating} onShow={showSound} onLocate={locate} />
        ))}
        {note && (
          <p className={panel.status} data-error={note.error || undefined} role={note.error ? "alert" : "status"}>
            {note.text}
          </p>
        )}
        {loading && groups.length > 0 && <Loading />}
      </div>
    </section>
  );
}

/** Say that the checks are unavailable, failed or are still loading. */
function ProblemsPlaceholder({ unavailable, error }: { unavailable: boolean; error: string | null }): ReactElement {
  if (unavailable) {
    return <EmptyState icon={<CheckCircleIcon />} title="Checks unavailable" />;
  }

  if (error) {
    return (
      <p className={panel.status} data-error="">
        {checkFailed(error)}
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

interface GroupProps {
  group: ProblemGroup;
  locating: boolean;

  /** Null when the view can't show sounds. */
  onShow: ((soundId: number) => void) | null;
  onLocate(storedPath: string | null): void;
}

/**
 * Show one kind of problem under a heading that folds its rows. A large group
 * shows its rows a page at a time through Show more. The missing files group
 * offers Search folder beside its heading.
 */
function Group({ group, locating, onShow, onLocate }: GroupProps): ReactElement {
  const [toggled, setToggled] = useState<boolean | null>(null);
  const [asked, setAsked] = useState(GROUP_ROWS);

  const open = toggled ?? startsOpen(group);
  const title = groupTitle(group);
  const hint = KIND_TITLES[group.kind]?.hint ?? "";
  const rows = rowsShown(group, asked);
  const more = Math.min(group.problems.length - rows, MORE_ROWS);
  const rowsId = `problems-${group.kind}-rows`;

  return (
    <section className={styles.group} aria-label={title}>
      <div className={styles.heading}>
        <button
          type="button"
          className={styles.toggle}
          data-row=""
          aria-expanded={open}
          aria-controls={rowsId}
          onClick={() => setToggled(!open)}
        >
          <SmallChevronRightIcon className={styles.chevron} />
          <span className={styles.kindIcon} data-severity={group.severity}>
            {ICONS[group.kind] ?? <ErrorIcon />}
          </span>
          <span className={styles.title}>{title}</span>
          <span className={panel.count}>{count(group.problems.length)}</span>
          {hint && <span className={styles.hint}>{hint}</span>}
        </button>
        {group.kind === "missingFile" && (
          <button
            type="button"
            className={panel.button}
            data-small=""
            disabled={locating}
            title={SEARCH_FOLDER_TITLE}
            onClick={() => onLocate(null)}
          >
            <FindFilesIcon />
            Search folder…
          </button>
        )}
      </div>
      {open && (
        <>
          <ul id={rowsId} className={panel.card}>
            {group.problems.slice(0, rows).map((problem, index) => (
              <Problem
                key={problemKey(problem, index)}
                problem={problem}
                locating={locating}
                onShow={onShow}
                onLocate={onLocate}
              />
            ))}
          </ul>
          {more > 0 && (
            <button type="button" className={panel.more} onClick={() => setAsked(asked + MORE_ROWS)}>
              {showMoreOf(more, group.problems.length)}
            </button>
          )}
        </>
      )}
    </section>
  );
}

interface ProblemProps {
  problem: ArchiveProblem;
  locating: boolean;
  onShow: ((soundId: number) => void) | null;
  onLocate(storedPath: string | null): void;
}

/**
 * Show one problem. A problem of a sound shows the sound's row, and clicking
 * the row shows the sound. A missing file gets a Locate button.
 */
function Problem({ problem, locating, onShow, onLocate }: ProblemProps): ReactElement {
  const { soundId } = problem;
  const path = problem.kind === "missingFile" ? problem.path : undefined;
  const noun = fileKind(problem.fileKind ?? "file");

  let action: ReactNode = null;
  if (path !== undefined) {
    action = (
      <span className={styles.action}>
        <button
          type="button"
          className={panel.button}
          data-small=""
          disabled={locating}
          title={locateTitle(path)}
          aria-label={locateLabel(noun, problem.soundName, path)}
          onClick={() => onLocate(path)}
        >
          Locate…
        </button>
      </span>
    );
  }

  if (soundId === undefined) {
    return (
      <li className={`${panel.cardRow} ${styles.problem}`}>
        <div className={styles.alone}>
          <span className={styles.kindIcon} data-severity={problem.severity}>
            {ICONS[problem.kind] ?? <ErrorIcon />}
          </span>
          {path !== undefined ? (
            <span className={styles.only} title={problem.message}>
              Missing {noun} <span className={styles.path}>{path}</span>
            </span>
          ) : (
            <span className={styles.only}>{problem.message}</span>
          )}
        </div>
        {action}
      </li>
    );
  }

  return (
    <li className={`${panel.cardRow} ${styles.problem}`}>
      <button
        type="button"
        className={`${panel.rowButton} ${styles.sound}`}
        data-row=""
        disabled={!onShow}
        onClick={() => onShow?.(soundId)}
      >
        <span className={panel.id}>{soundId}</span>
        <span className={`${panel.name} ${styles.soundName}`}>{problem.soundName}</span>
        <span className={styles.type}>
          <TypePill type={problem.soundType} />
        </span>
        <span className={styles.message} title={problem.message}>
          {problem.message}
        </span>
      </button>
      {action}
    </li>
  );
}

/** What the last file search found, or why it failed. */
interface LocateNote {
  text: string;
  error: boolean;
}

/** Missing-file searches started from the Problems view. */
interface Locate {
  locating: boolean;
  note: LocateNote | null;
  locate(storedPath: string | null): Promise<void>;
}

/**
 * Search for an archive's missing files and keep a note of what the last
 * search found. One search runs at a time.
 *
 * locate takes a missing file's stored path, or null to search a folder for
 * all of the archive's missing files. A completed search refreshes the
 * archive's problems unless it failed.
 */
function useLocate(archiveId: string): Locate {
  const player = useContext(SoundPlayerContext);
  const [locating, setLocating] = useState(false);
  const [note, setNote] = useState<LocateNote | null>(null);

  async function locate(storedPath: string | null): Promise<void> {
    if (locating) {
      return;
    }

    setLocating(true);
    setNote(null);
    try {
      const result = await findFiles(player, archiveId, storedPath);

      // A cancelled dialog returns null and changes nothing.
      if (result === null) {
        return;
      }

      const found = findResult(result);
      if (found) {
        setNote(found);
      }

      if (!found?.error) {
        problemsQuery.refresh(archiveId);
      }
    } catch (reason) {
      setNote({ text: errorMessage(reason), error: true });
    } finally {
      setLocating(false);
    }
  }

  return { locating, note, locate };
}

/**
 * Ask the user for a missing file by its stored path, or for a folder to
 * search for all of them when storedPath is null.
 *
 * Through the player, a found file also clears the archive's cached sound
 * durations. A harness has no player and asks the host directly.
 */
function findFiles(
  player: SoundPlayer | null,
  archiveId: string,
  storedPath: string | null,
): Promise<FileSearchResult> {
  const mode = storedPath === null ? "folder" : "file";
  if (player) {
    return player.findFiles(archiveId, storedPath, mode);
  }

  return locateMissingFile(archiveId, storedPath, mode);
}
