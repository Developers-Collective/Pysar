// The History view's version graph: the archive file's versions as branches
// with the newest first, like git. Each save adds a version to the current
// branch. Switching branch writes that branch's newest version to the file.
// A row opens to what its version changed, and each change can be reverted.
// Compare compares any two versions or a version with the archive as it is.

import { type CSSProperties, type ReactElement, type ReactNode, useContext, useEffect, useId, useState } from "react";
import type { ArchiveVersion, Branches, VersionChange } from "../../../shared/sidebar";
import { showError } from "../../core/pageErrors";
import { fileName } from "../../core/wording/words";
import type { ArchiveTab } from "../../core/workspace/useArchiveTabs";
import { PencilIcon, SmallChevronRightIcon } from "../../ui/icons";
import { changesPlayback } from "../patches/patchRequests";
import { skipText } from "../patches/patchWording";
import { SoundPlayerContext } from "../player/playerContext";
import { type GraphRow, type LaneLine, layoutGraph } from "./graphLayout";
import {
  getBranches,
  getVersionChanges,
  getVersions,
  onVersionsChanged,
  renameVersion,
  restoreVersion,
  revertChange,
} from "./historyHost";
import { versionTime } from "./historyModel";
import {
  editsLabel,
  RENAME_VERSION_FAILED,
  RESTORE_FAILED,
  REVERT_FAILED,
  renameLabel,
  versionLabel,
} from "./historyWords";
import { BranchBar, BranchPill, InlineName, laneColor, NewBranch, reportFailure } from "./VersionBranches";
import { ComparePanel, type Comparison, LoadedChanges } from "./VersionComparison";
import styles from "./VersionGraph.module.css";

// Lane geometry in px. Keep ROW in sync with .row's height in
// VersionGraph.module.css.
const LANE = 14;
const EDGE = 10;
const ROW = 36;
const MIDDLE = ROW / 2;
const laneX = (lane: number): number => EDGE + lane * LANE;

/** An archive's versions and branches. Each is null when the host has none. */
interface SavedVersions {
  versions: ArchiveVersion[] | null;
  branches: Branches | null;
}

/** Revert one change between two versions as a new edit. */
type Revert = (earlier: string, later: string, change: VersionChange) => Promise<void>;

/**
 * Return an archive's versions and branches, or undefined until they first
 * load. They load again whenever the host says they changed.
 */
function useVersionGraph(id: string): SavedVersions | undefined {
  const [graph, setGraph] = useState<SavedVersions | undefined>(undefined);

  useEffect(() => {
    let live = true;
    const load = (): void => {
      void Promise.all([getVersions(id), getBranches(id)]).then(
        ([versions, branches]) => {
          if (live) {
            setGraph({ versions, branches });
          }
        },
        () => {},
      );
    };

    load();
    const stop = onVersionsChanged(change => {
      if (change.id === id) {
        load();
      }
    });

    return () => {
      live = false;
      stop();
    };
  }, [id]);

  return graph;
}

/**
 * Return a function that reverts one change of a version as a new edit. When
 * the edit changes the playing sound, the sound plays again with the result.
 */
function useRevert(archiveId: string): Revert {
  const player = useContext(SoundPlayerContext);

  return async (earlier, later, change) => {
    try {
      const outcomes = await revertChange(archiveId, earlier, later, change);
      const skipped = outcomes.find(outcome => outcome.skip);
      if (skipped && outcomes.every(outcome => outcome.skip)) {
        showError(REVERT_FAILED, skipText(skipped));
      }

      const held = player?.getSnapshot();
      const sound = held?.documentId === archiveId ? held.sound : null;
      if (player && sound && changesPlayback(outcomes, sound.name)) {
        player.replay(archiveId, sound.sound_id);
      }
    } catch (error) {
      showError(REVERT_FAILED, error);
    }
  };
}

interface VersionGraphProps {
  archive: ArchiveTab;

  /** Number of unsaved edits, for the unsaved changes row. */
  edits: number;
}

/**
 * Show the graph of an archive's versions and branches, the newest first.
 * Each version's row has actions to rename, branch, compare and restore it.
 */
export function VersionGraph({ archive, edits }: VersionGraphProps): ReactElement | null {
  const graph = useVersionGraph(archive.id);
  const revert = useRevert(archive.id);
  const headingId = useId();

  // The open New branch field and the version where the branch starts. A null
  // at starts it at the current branch's newest version.
  const [branching, setBranching] = useState<{ at: string | null } | null>(null);
  const [comparison, setComparison] = useState<Comparison | null>(null);

  const versions = graph?.versions;
  const branches = graph?.branches;
  if (!versions?.length || !branches) {
    return null;
  }

  const layout = layoutGraph(versions, branches, archive.dirty);
  const currentHead = branches.branches.find(branch => branch.name === branches.current)?.head ?? null;
  const width = laneX(layout.lanes - 1) + EDGE;
  const branchFrom = versions.find(version => version.id === branching?.at);

  return (
    <section
      className={styles.versions}
      aria-labelledby={headingId}
      style={{ "--lanes-width": `${width}px` } as CSSProperties}
    >
      <h2 id={headingId} className={styles.srOnly}>
        Versions
      </h2>
      <BranchBar
        archiveId={archive.id}
        branches={branches}
        laneOf={layout.laneOf}
        onNew={() => setBranching({ at: null })}
      />
      {branching && (
        <NewBranch
          archiveId={archive.id}
          at={branching.at}
          label={branchFrom ? versionLabel(branchFrom) : null}
          onDone={() => setBranching(null)}
        />
      )}
      {comparison && (
        <ComparePanel
          archive={archive}
          versions={versions}
          comparison={comparison}
          onChange={setComparison}
          onClose={() => setComparison(null)}
          onRevert={revert}
        />
      )}

      <ol className={styles.graph} aria-label="Versions">
        {layout.rows.map(row =>
          row.version ? (
            <VersionRow
              key={row.id}
              archive={archive}
              row={row}
              version={row.version}
              width={width}
              laneOf={layout.laneOf}
              currentBranch={branches.current}
              current={row.id === currentHead}
              onBranch={at => setBranching({ at })}
              onCompare={earlier => setComparison({ earlier, later: null })}
              onRevert={revert}
            />
          ) : (
            <UnsavedRow key={row.id} row={row} width={width} edits={edits} />
          ),
        )}
      </ol>
    </section>
  );
}

/** Show the row of the archive's unsaved changes, above its versions. */
function UnsavedRow({ row, width, edits }: { row: GraphRow; width: number; edits: number }): ReactElement {
  return (
    <li className={styles.row} data-unsaved="">
      <Lines row={row} width={width} />
      <div className={styles.content}>
        <span className={styles.unsavedLabel}>Unsaved changes</span>
        <span className={styles.meta}>{editsLabel(edits)}</span>
      </div>
    </li>
  );
}

interface VersionRowProps {
  archive: ArchiveTab;
  row: GraphRow;
  version: ArchiveVersion;
  width: number;
  laneOf: Map<string, number>;

  /** The current branch's name, to mark its pill among the row's heads. */
  currentBranch: string;

  /** Whether the row holds the current branch's newest version. */
  current: boolean;
  onBranch(at: string): void;
  onCompare(earlier: string): void;
  onRevert: Revert;
}

/**
 * Show a version's row with its branch pills, time and actions. A version
 * other than the original opens to list what it changed.
 */
function VersionRow({
  archive,
  row,
  version,
  width,
  laneOf,
  currentBranch,
  current,
  onBranch,
  onCompare,
  onRevert,
}: VersionRowProps): ReactElement {
  const [expanded, setExpanded] = useState(false);
  const [renaming, setRenaming] = useState(false);

  const parent = version.parent;
  const original = parent === null;
  const label = versionLabel(version);

  // The archive file holds this version right now.
  const shown = current && !archive.dirty;
  const file = fileName(version.path);
  const elsewhere = file !== fileName(archive.path) ? file : null;

  const rename = (name: string | null): void => {
    setRenaming(false);
    if (name !== (version.name ?? "")) {
      reportFailure(renameVersion(archive.id, version.id, name), RENAME_VERSION_FAILED);
    }
  };

  let title: ReactNode;
  if (renaming) {
    title = <InlineName initial={version.name ?? ""} placeholder={label} label="Version name" onDone={rename} />;
  } else if (original) {
    title = (
      <span className={styles.label} title={version.path}>
        {label}
      </span>
    );
  } else {
    title = (
      <button
        type="button"
        className={styles.toggle}
        aria-expanded={expanded}
        title={version.path}
        onClick={() => setExpanded(!expanded)}
      >
        <span className={styles.label}>{label}</span>
        <SmallChevronRightIcon className={styles.chevron} />
      </button>
    );
  }

  return (
    <>
      <li className={styles.row} data-shown={shown || undefined} data-original={original || undefined}>
        <Lines row={row} width={width} current={current} original={original} />
        <div className={styles.content}>
          {title}
          {row.heads.map(name => (
            <BranchPill key={name} name={name} lane={laneOf.get(name) ?? row.lane} current={name === currentBranch} />
          ))}
          {elsewhere && <span className={styles.meta}>{elsewhere}</span>}
          <span className={styles.end}>
            <span className={styles.actions}>
              {!renaming && (
                <button
                  type="button"
                  className={styles.iconAction}
                  aria-label={renameLabel(label)}
                  title="Rename"
                  onClick={() => setRenaming(true)}
                >
                  <PencilIcon />
                </button>
              )}
              <button type="button" className={styles.textAction} onClick={() => onBranch(version.id)}>
                Branch
              </button>
              {!shown && (
                <button type="button" className={styles.textAction} onClick={() => onCompare(version.id)}>
                  Compare
                </button>
              )}
              {!shown && (
                <button
                  type="button"
                  className={styles.textAction}
                  onClick={() => reportFailure(restoreVersion(archive.id, version.id), RESTORE_FAILED)}
                >
                  Restore
                </button>
              )}
            </span>
            <time className={styles.time} dateTime={new Date(version.created * 1000).toISOString()}>
              {versionTime(version.created)}
            </time>
          </span>
        </div>
      </li>
      {expanded && parent !== null && (
        <li className={styles.between}>
          <Passing lanes={row.below} width={width} />
          <div className={styles.betweenContent}>
            <LoadedChanges
              load={() => getVersionChanges(archive.id, version.id)}
              loadKey={`${archive.id}/${version.id}`}
              onRevert={change => onRevert(parent, version.id, change)}
            />
          </div>
        </li>
      )}
    </>
  );
}

interface LinesProps {
  row: GraphRow;
  width: number;

  /** Draw the bigger node of the current branch's newest version. */
  current?: boolean;

  /** Draw the hollow node of the original version. */
  original?: boolean;
}

/**
 * Draw a row's piece of the branch lines and the row's node on them. The
 * current branch's newest version gets a bigger node. The original version
 * and the unsaved row get a hollow one.
 */
function Lines({ row, width, current = false, original = false }: LinesProps): ReactElement {
  const x = laneX(row.lane);
  const unsaved = row.version === null;

  return (
    <svg className={styles.lines} width={width} height={ROW} viewBox={`0 0 ${width} ${ROW}`} aria-hidden="true">
      {row.passing.map(line => (
        <path
          key={`p${line.lane}`}
          className={laneColor(line.lane)}
          data-dashed={line.dashed || undefined}
          d={`M${laneX(line.lane)} 0V${ROW}`}
        />
      ))}
      {row.arriving.map((line, index) => (
        <path
          key={`a${index}`}
          className={laneColor(line.from)}
          data-dashed={line.dashed || undefined}
          d={arrivingPath(laneX(line.from), x)}
        />
      ))}
      {row.leaving.map(line => (
        <path
          key={`l${line.lane}`}
          className={laneColor(line.lane)}
          data-dashed={line.dashed || undefined}
          d={`M${x} ${MIDDLE}V${ROW}`}
        />
      ))}
      <circle
        className={`${styles.node} ${laneColor(row.lane)}`}
        cx={x}
        cy={MIDDLE}
        r={current ? 5 : 4}
        data-current={current || undefined}
        data-hollow={original || unsaved || undefined}
        data-dashed={unsaved || undefined}
      />
    </svg>
  );
}

/**
 * Return the SVG path of a line that comes in at the top of a row at x from
 * and ends at the row's node at x. A line from another lane bends over.
 */
function arrivingPath(from: number, x: number): string {
  if (from === x) {
    return `M${x} 0V${MIDDLE}`;
  }

  return `M${from} 0C${from} ${MIDDLE * 0.7} ${x} ${MIDDLE * 0.3} ${x} ${MIDDLE}`;
}

/**
 * Draw the branch lines that run past what shows between two rows, like the
 * changes of an opened version.
 */
function Passing({ lanes, width }: { lanes: LaneLine[]; width: number }): ReactElement {
  return (
    <span className={styles.passing} style={{ width }} aria-hidden="true">
      {lanes.map(line => (
        <span
          key={line.lane}
          className={`${styles.passingLine} ${laneColor(line.lane)}`}
          style={{ left: laneX(line.lane) }}
          data-dashed={line.dashed || undefined}
        />
      ))}
    </span>
  );
}
