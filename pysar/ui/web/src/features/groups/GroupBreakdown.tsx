import { useMemo } from "react";
import type { GroupFileRow } from "../../../shared/groups";
import { formatBytes } from "../details/useSoundDetails";
import styles from "./GroupStage.module.css";
import { groupBreakdown } from "./groupsModel";
import { BREAKDOWN_LABELS, segmentTitle } from "./groupsWords";

/**
 * A bar of a group's bytes by the kind of data they hold, with a legend under
 * it. The legend names each kind with its size, so the colors only repeat
 * what the words say. A group without bytes shows nothing.
 */
export function GroupBreakdown({ files }: { files: readonly GroupFileRow[] }) {
  const { total, segments } = useMemo(() => groupBreakdown(files), [files]);
  if (total <= 0) {
    return null;
  }

  return (
    <div className={styles.breakdown}>
      <div className={styles.meter} aria-hidden="true">
        {segments.map(segment => (
          <span
            key={segment.category}
            className={styles.segment}
            data-category={segment.category}
            style={{ flexGrow: segment.share }}
            title={segmentTitle(BREAKDOWN_LABELS[segment.category], formatBytes(segment.bytes), segment.share)}
          />
        ))}
      </div>
      <ul className={styles.legend} aria-label="Contents">
        {segments.map(segment => (
          <li key={segment.category}>
            <span className={styles.dot} data-category={segment.category} />
            <span>{BREAKDOWN_LABELS[segment.category]}</span>
            <span className={styles.legendSize}>{formatBytes(segment.bytes)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
