import type { ReactElement } from "react";
import type { SoundFile } from "../../shared/archives";
import { archiveVersion } from "../core/workspace/archiveVersion";
import { PlatformIcon } from "./icons";
import styles from "./PlatformBadge.module.css";
import { fileColor } from "./platformBadgeModel";
import { badgeTitle, fileBadgeTitle } from "./shellWords";

interface PlatformBadgeProps {
  platform: string;
  large?: boolean;
  family?: string | null;
}

/**
 * Identify the console and any library outside its SDK, such as JAudio2.
 * Render nothing for a file without a console, like a WAV file opened on its
 * own. Its platform is "".
 */
export function PlatformBadge({ platform, large, family }: PlatformBadgeProps): ReactElement | null {
  if (!platform) {
    return null;
  }

  const title = badgeTitle(platform, family ?? null) ?? undefined;

  return (
    <span className={styles.badge} data-platform={platform} data-large={large ?? false} title={title}>
      <PlatformIcon platform={platform} />
      <span>{platform}</span>
      {family && <span className={styles.family}>{family}</span>}
    </span>
  );
}

interface ArchiveVersionProps {
  platform: string;
  version?: string | null;
  family?: string | null;
}

/** Show a known archive format version. Omit unknown versions. */
export function ArchiveVersion({ platform, version, family }: ArchiveVersionProps): ReactElement | null {
  const known = archiveVersion(platform, version, family);
  if (!known) {
    return null;
  }

  return (
    <span className={styles.version} title={known.title}>
      {known.label}
    </span>
  );
}

/** Name a standalone sound file's format, like BRSTM. */
export function FileBadge({ file }: { file: SoundFile }): ReactElement {
  return (
    <span className={styles.file} data-kind={fileColor(file.kind)} title={fileBadgeTitle(file.format, file.kind)}>
      {file.format}
    </span>
  );
}
