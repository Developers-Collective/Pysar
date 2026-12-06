import { type ReactElement, useEffect, useState } from "react";
import type { ArchiveDocument, SoundRow } from "../../../shared/archives";
import type { SoundVersion } from "../../../shared/sidebar";
import { count } from "../../core/wording/words";
import view from "../../ui/details/Details.module.css";
import { getSoundVersions, onVersionsChanged } from "./historyHost";
import { versionTime } from "./historyModel";
import styles from "./SoundVersions.module.css";
import { VersionChangeList } from "./VersionChangeList";

interface SoundVersionsProps {
  archive: ArchiveDocument;
  sound: SoundRow;
}

/**
 * Show the Versions section of Details: each saved version that changed the
 * sound and what it changed, the newest first. The section renders nothing
 * when no save changed the sound.
 */
export function SoundVersions({ archive, sound }: SoundVersionsProps): ReactElement | null {
  const versions = useSoundVersions(archive, sound.sound_id);
  if (!versions?.length) {
    return null;
  }

  return (
    <section className={view.section} aria-label="Versions">
      <h4 className={view.heading}>
        Versions<span>{count(versions.length)}</span>
      </h4>
      <ol className={styles.list}>
        {versions.map(each => (
          <li key={each.version} className={styles.version}>
            <div className={styles.head}>
              <span className={styles.label}>{each.versionName ?? "Saved"}</span>
              <time className={styles.time} dateTime={new Date(each.created * 1000).toISOString()}>
                {versionTime(each.created)}
              </time>
            </div>
            <VersionChangeList changes={[each.change]} named={false} />
          </li>
        ))}
      </ol>
    </section>
  );
}

/**
 * Return the saved versions that changed a sound.
 *
 * The result is null while the versions load and when the host call fails.
 * It stays null for an archive inside another file like a DS ROM. Such an
 * archive has no versions. The versions load again whenever the archive's
 * versions change.
 */
function useSoundVersions(archive: ArchiveDocument, soundId: number): SoundVersion[] | null {
  const [found, setFound] = useState<{ key: string; versions: SoundVersion[] } | null>(null);
  const key = `${archive.id}/${soundId}`;
  const inner = archive.inner !== null;

  useEffect(() => {
    if (inner) {
      return;
    }

    let live = true;
    const load = (): void => {
      void getSoundVersions(archive.id, soundId).then(
        versions => {
          if (live) {
            setFound({ key, versions });
          }
        },
        () => {},
      );
    };

    load();
    const stop = onVersionsChanged(change => {
      if (change.id === archive.id) {
        load();
      }
    });

    return () => {
      live = false;
      stop();
    };
  }, [archive.id, soundId, key, inner]);

  // The last result can belong to the sound shown before. It counts only
  // while it matches the sound shown now.
  return found?.key === key ? found.versions : null;
}
