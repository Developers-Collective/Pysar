import type { ReactElement } from "react";
import { WarningIcon } from "../ui/icons";
import styles from "./PreviewNotice.module.css";
import { PREVIEW_TITLE, previewNotice } from "./shellWords";
import { isPreviewPlatform } from "./toolbarActionsModel";

/** Mark unfinished platform support throughout the open resource's views. */
export function PreviewNotice({ platform }: { platform: string | null | undefined }): ReactElement | null {
  if (!platform || !isPreviewPlatform(platform)) {
    return null;
  }

  return (
    <aside className={styles.notice} aria-label="Preview feature">
      <WarningIcon width="20" height="20" />
      <strong>{PREVIEW_TITLE}</strong>
      <span>{previewNotice(platform)}</span>
    </aside>
  );
}
