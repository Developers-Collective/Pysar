import { useEffect, useState } from "react";
import type { ArchiveDocument, SoundRow } from "../../shared/archives";
import type { SoundVersion } from "../../shared/sidebar";
import { versionTime } from "../sidebar/historyModel";
import { VersionChangeList } from "../views/VersionChangeList";
import styles from "./SoundVersions.module.css";
import view from "./StreamView.module.css";

/** The saved versions that changed the sound and how, the newest first (desktop.getSoundVersions). Renders nothing
    for a sound no save changed. */
export function SoundVersions({ archive, sound }: { archive: ArchiveDocument; sound: SoundRow }) {
  const versions = useSoundVersions(archive, sound.sound_id);
  if (!versions?.length) return null;
  return <section className={view.section} aria-label="Versions">
    <h4 className={view.heading}>Versions<span>{versions.length.toLocaleString("en-US")}</span></h4>
    <ol className={styles.list}>
      {versions.map(each => <li key={each.version} className={styles.version}>
        <div className={styles.head}>
          <span className={styles.label}>{each.versionName ?? "Saved"}</span>
          <time className={styles.time} dateTime={new Date(each.created * 1000).toISOString()}>{versionTime(each.created)}</time>
        </div>
        <VersionChangeList changes={[each.change]} named={false} />
      </li>)}
    </ol>
  </section>;
}

/** null while loading, for archives without versions and when the host fails. Loaded again after each save. */
function useSoundVersions(archive: ArchiveDocument, soundId: number): SoundVersion[] | null {
  const [found, setFound] = useState<{ key: string; versions: SoundVersion[] } | null>(null);
  const key = `${archive.id}/${soundId}`;
  const inner = archive.inner !== null;
  useEffect(() => {
    if (inner) return;
    let live = true;
    const load = () => void window.desktop.getSoundVersions(archive.id, soundId).then(
      versions => { if (live) setFound({ key, versions }); }, () => {});
    load();
    const stop = window.desktop.onVersionsChanged(change => { if (change.id === archive.id) load(); });
    return () => { live = false; stop(); };
  }, [archive.id, soundId, key, inner]);
  return found?.key === key ? found.versions : null;
}
