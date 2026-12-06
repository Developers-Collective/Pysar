import type { ReactElement } from "react";
import type { ArchiveDocument } from "../../../shared/archives";
import { NoticeIcon } from "../../ui/icons";
import styles from "./OpenProblemsPill.module.css";
import { openNotice } from "./repairModel";
import { openRepair } from "./repairRequests";
import { reviewLabel } from "./repairWords";

/**
 * Show a quiet notice of the archive's problems in the sound list's heading,
 * like "361 problems found", with Review beside it. Review opens the Repair
 * sheet, and the sheet counts the same problems. The notice goes away after
 * a repair and comes back with Undo.
 */
export function OpenProblemsPill({ archive }: { archive: ArchiveDocument }): ReactElement | null {
  const notice = openNotice(archive.problems, archive.damaged ?? false);
  if (!notice) {
    return null;
  }

  return (
    <button
      type="button"
      className={styles.pill}
      title={notice.text}
      aria-label={reviewLabel(notice.text)}
      onClick={() => openRepair(archive.id)}
    >
      <NoticeIcon className={styles.icon} />
      <span className={styles.text}>{notice.text}</span>
      <span className={styles.short}>{notice.short}</span>
      <span className={styles.review}>Review…</span>
    </button>
  );
}
