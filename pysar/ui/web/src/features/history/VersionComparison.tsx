import { type ReactElement, useEffect, useRef, useState } from "react";
import type { ArchiveVersion, VersionChange } from "../../../shared/sidebar";
import type { ArchiveTab } from "../../core/workspace/useArchiveTabs";
import { ArrowRightIcon, SmallCloseIcon } from "../../ui/icons";
import panel from "../../ui/panel/panel.module.css";
import { compareVersions } from "./historyHost";
import { COMPARE_FAILED, NO_VERSION_CHANGES, SAME_VERSION, versionChoice } from "./historyWords";
import { VersionChangeList } from "./VersionChangeList";
import styles from "./VersionGraph.module.css";

/** Two versions to compare, by ID. A null later is the archive as it is now. */
export interface Comparison {
  earlier: string;
  later: string | null;
}

interface ComparePanelProps {
  archive: ArchiveTab;
  versions: readonly ArchiveVersion[];
  comparison: Comparison;
  onChange(comparison: Comparison): void;
  onClose(): void;
  onRevert(earlier: string, later: string, change: VersionChange): void;
}

/**
 * Show the panel that compares two versions, or a version with the archive
 * as it is now ("Current"). Revert shows only when both sides are versions.
 */
export function ComparePanel({
  archive,
  versions,
  comparison,
  onChange,
  onClose,
  onRevert,
}: ComparePanelProps): ReactElement {
  const { earlier, later } = comparison;

  // The current archive changes with every edit, so its edit revision is
  // part of the key.
  const laterKey = later ?? `current/${archive.editRevision}`;
  const loadKey = `${archive.id}/${earlier}/${laterKey}`;

  let revert: ((change: VersionChange) => void) | undefined;
  if (later) {
    revert = change => onRevert(earlier, later, change);
  }

  const options = versions.map(version => (
    <option key={version.id} value={version.id}>
      {versionChoice(version)}
    </option>
  ));

  return (
    <div className={styles.compare} role="group" aria-label="Compare versions">
      <div className={styles.compareBar}>
        <select
          className={styles.compareSelect}
          aria-label="From"
          value={earlier}
          onChange={event => onChange({ earlier: event.target.value, later })}
        >
          {options}
        </select>
        <ArrowRightIcon className={styles.compareArrow} aria-label="to" />
        <select
          className={styles.compareSelect}
          aria-label="To"
          value={later ?? ""}
          onChange={event => onChange({ earlier, later: event.target.value || null })}
        >
          <option value="">Current</option>
          {options}
        </select>
        <button
          type="button"
          className={styles.iconAction}
          aria-label="Close comparison"
          title="Close"
          onClick={onClose}
        >
          <SmallCloseIcon />
        </button>
      </div>
      {earlier === later ? (
        <p className={panel.status}>{SAME_VERSION}</p>
      ) : (
        <LoadedChanges load={() => compareVersions(archive.id, earlier, later)} loadKey={loadKey} onRevert={revert} />
      )}
    </div>
  );
}

interface LoadedChangesProps {
  load(): Promise<VersionChange[] | null>;

  /** Identifies what load returns. A new key loads the changes again. */
  loadKey: string;
  onRevert?: (change: VersionChange) => void;
}

/**
 * Show the list of changes that load returns. The list loads again whenever
 * loadKey changes. The last list stays on screen while the next one loads.
 */
export function LoadedChanges({ load, loadKey, onRevert }: LoadedChangesProps): ReactElement {
  const [found, setFound] = useState<VersionChange[] | null | undefined>(undefined);
  const [failed, setFailed] = useState<string | null>(null);

  // load is a new function on every render. The effect calls the latest one
  // through this ref and runs only when loadKey changes.
  const latest = useRef(load);
  latest.current = load;

  useEffect(() => {
    let live = true;
    latest.current().then(
      changes => {
        if (live) {
          setFound(changes);
        }
      },
      () => {
        if (live) {
          setFailed(loadKey);
        }
      },
    );

    return () => {
      live = false;
    };
  }, [loadKey]);

  if (failed === loadKey) {
    return (
      <p className={panel.status} data-error="">
        {COMPARE_FAILED}
      </p>
    );
  }

  if (found === undefined) {
    return (
      <p className={panel.status} role="status">
        Comparing…
      </p>
    );
  }

  if (!found?.length) {
    return <p className={panel.status}>{NO_VERSION_CHANGES}</p>;
  }

  return <VersionChangeList changes={found} onRevert={onRevert} />;
}
