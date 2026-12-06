import { type ReactElement, useId, useState } from "react";
import type { GroupRow } from "../../../shared/groups";
import styles from "../../ui/sheet/ExportOptions.module.css";
import kit from "../../ui/sheet/Sheet.module.css";
import { GroupContentSheet } from "./GroupContentSheet";
import type { GroupChange, GroupTab } from "./groupsModel";
import { FILE_CHOICES_CHANGED, groupOption, moveLabel, moveTitle, NO_DESTINATIONS } from "./groupsWords";

/** The files or load entries selected for moving to another group. */
export interface GroupTransfer {
  /** The table that entries index into. */
  tab: GroupTab;
  entries: readonly number[];

  /** What moves: one entry's name, or a count like "3 files". */
  label: string;

  /** The edit revision that the entries were selected at. */
  revision: number;
}

interface GroupMoveSheetProps {
  source: number;
  groups: readonly GroupRow[];
  transfer: GroupTransfer;
  revision: number;
  busy: boolean;
  onApply(change: GroupChange, revision: number): Promise<string | null>;
  onClose(): void;
}

/** Move files or load entries to a group chosen from the archive's list. */
export function GroupMoveSheet(props: GroupMoveSheetProps): ReactElement {
  const { source, groups, transfer, revision, busy, onApply, onClose } = props;
  const destinations = groups.filter(group => group.index !== source);
  const [target, setTarget] = useState<number | null>(destinations[0]?.index ?? null);
  const [problem, setProblem] = useState<string | null>(null);
  const id = useId();
  const stale = revision !== transfer.revision;

  async function submit(): Promise<void> {
    if (target === null || stale) {
      return;
    }

    const move = { entries: [...transfer.entries], group: target };
    const change = transfer.tab === "files" ? { moveFiles: move } : { moveLoads: move };
    const error = await onApply(change, transfer.revision);
    setProblem(error);
    if (!error) {
      onClose();
    }
  }

  return (
    <GroupContentSheet
      title={moveTitle(transfer.tab, transfer.entries.length)}
      action="Move"
      busy={busy}
      disabled={target === null || stale}
      problem={stale ? FILE_CHOICES_CHANGED : problem}
      onSubmit={() => void submit()}
      onClose={onClose}
    >
      <div className={styles.row}>
        <span className={styles.label}>{moveLabel(transfer.tab, transfer.entries.length)}</span>
        <span>{transfer.label}</span>
      </div>
      <div className={styles.row}>
        <label className={styles.label} htmlFor={id}>
          Group
        </label>
        <select
          id={id}
          className={`${kit.select} ${styles.control}`}
          value={target ?? ""}
          disabled={busy || stale || !destinations.length}
          onChange={event => setTarget(Number(event.target.value))}
        >
          {destinations.map(group => (
            <option key={group.index} value={group.index}>
              {groupOption(group.index, group.label)}
            </option>
          ))}
        </select>
      </div>
      {!destinations.length && <p>{NO_DESTINATIONS}</p>}
    </GroupContentSheet>
  );
}
