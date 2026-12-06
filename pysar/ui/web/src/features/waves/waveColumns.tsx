// The wave list's columns: what each shows, how wide it is, what a click on
// its heading sorts by and from which list width it shows.

import type { ReactNode } from "react";
import type { WaveArchiveSummary, WaveRow } from "../../../shared/waves";
import { LoopIcon, WarningIcon } from "../../ui/icons";
import styles from "./WaveGrid.module.css";
import {
  archiveShortLabel,
  archiveTitle,
  formatLength,
  formatLoop,
  formatRate,
  formatSize,
  usedBy,
  type WaveSortKey,
} from "./wavesModel";
import { andMore, COLUMN_HINTS, loopCellTitle, waveTitle } from "./wavesWords";

/** A list column with its width, its cells and its sort order. */
export interface Column {
  key: string;
  title: string;
  label: string;
  hint?: string;

  /** CSS grid track width, like "72px" or "minmax(96px, 1.3fr)". */
  width: string;

  /**
   * Minimum list width in px for the column to show. The least useful
   * columns drop first. While the Wave archive column shows, the other
   * columns need its narrowest width on top of this.
   */
  from: number;
  align?: "center" | "end";

  /** What a click on the column's heading sorts by. Not set for no sort. */
  sort?: WaveSortKey;
  cell(row: WaveRow, archive: WaveArchiveSummary | undefined): ReactNode;
}

// The Wave archive column at its narrowest, in px.
const ARCHIVE_ROOM = 110;

const ARCHIVE_COLUMN: Column = {
  key: "archive",
  title: "Wave archive",
  label: "Wave archive",
  hint: COLUMN_HINTS.archive,
  width: `minmax(${ARCHIVE_ROOM}px, 1fr)`,
  from: 420,
  sort: "index",
  cell: (_, archive) =>
    archive && (
      <span className={`${styles.text} ${styles.muted}`} title={archiveTitle(archive)}>
        {archiveShortLabel(archive)}
      </span>
    ),
};

const COLUMNS: Column[] = [
  {
    key: "index",
    title: "#",
    label: "Index",
    hint: COLUMN_HINTS.index,
    width: "48px",
    from: 0,
    align: "center",
    sort: "index",
    cell: row => <span className={styles.number}>{row.index}</span>,
  },
  {
    key: "name",
    title: "Wave",
    label: "Wave",
    hint: COLUMN_HINTS.name,
    width: "minmax(150px, 1.7fr)",
    from: 0,
    sort: "name",
    cell: row => waveName(row),
  },
  ARCHIVE_COLUMN,
  {
    key: "length",
    title: "Length",
    label: "Length",
    width: "84px",
    from: 290,
    align: "end",
    sort: "length",
    cell: row => waveLength(row),
  },
  {
    key: "rate",
    title: "Rate",
    label: "Sample rate",
    hint: "Its sample rate",
    width: "80px",
    from: 460,
    align: "end",
    sort: "rate",
    cell: row => <span className={styles.muted}>{formatRate(row.sampleRate)}</span>,
  },
  {
    key: "size",
    title: "Size",
    label: "Size",
    hint: COLUMN_HINTS.size,
    width: "72px",
    from: 560,
    align: "end",
    sort: "size",
    cell: row => <span className={styles.muted}>{formatSize(row.size)}</span>,
  },
  {
    key: "used",
    title: "Used by",
    label: "Used by",
    hint: COLUMN_HINTS.used,
    width: "minmax(96px, .8fr)",
    from: 380,
    sort: "used",
    cell: row => {
      const used = usedBy(row);
      return (
        <span className={`${styles.text} ${used.unused ? styles.muted : ""}`} title={used.title}>
          {used.text}
        </span>
      );
    },
  },
];

/**
 * The columns that fit a list width in px. Only a list of several wave
 * archives' waves shows the Wave archive column, and only from 420 px.
 */
export function columnsFor(width: number, scoped: boolean): Column[] {
  const archive = !scoped && width >= ARCHIVE_COLUMN.from;
  const room = archive ? width - ARCHIVE_ROOM : width;

  return COLUMNS.filter(column => (column === ARCHIVE_COLUMN ? archive : room >= column.from));
}

// The wave's name, else "Wave 12" muted. An unreadable wave gets a warning
// after it.
function waveName(row: WaveRow): ReactNode {
  return (
    <>
      {row.name ? (
        <span className={styles.text} title={row.sounds > 1 ? andMore(row.name, row.sounds - 1) : row.name}>
          {row.name}
        </span>
      ) : (
        <span className={`${styles.text} ${styles.muted}`}>{waveTitle(null, row.index)}</span>
      )}
      {row.error && (
        <span className={styles.unreadable} title={row.error}>
          <WarningIcon />
          Unreadable
        </span>
      )}
    </>
  );
}

// A looping wave's length follows the loop icon. Its tooltip says where the
// wave loops.
function waveLength(row: WaveRow): ReactNode {
  if (!row.loop) {
    return formatLength(row);
  }

  return (
    <span className={styles.looping} title={loopCellTitle(formatLoop(row))}>
      <LoopIcon />
      {formatLength(row)}
    </span>
  );
}
