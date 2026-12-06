import { type ReactElement, useState } from "react";
import { archiveCache } from "../../core/workspace/archiveCaches";
import type { ArchiveTab } from "../../core/workspace/useArchiveTabs";
import styles from "./WaveSoundData.module.css";
import { WaveSoundDataView } from "./WaveSoundDataView";
import { WavesView } from "./WavesView";

const modes = archiveCache<boolean>();

/** Switch between source waves and the WSD files that describe wave sounds. */
export function WavesWorkspace({ archive }: { archive: ArchiveTab }): ReactElement {
  const [wsd, setWsd] = useState(() => modes.get(archive.id) ?? true);
  const supported = ["NW4R", "CTR", "CAFE"].includes(archive.family ?? "");
  if (!supported || (archive.file && archive.file.kind !== "WSD")) {
    return <WavesView archive={archive} />;
  }

  const modeControl = (
    <select
      aria-label="Waves view"
      className={styles.select}
      value={wsd ? "wsd" : "waves"}
      onChange={event => {
        const selected = event.target.value === "wsd";
        modes.set(archive.id, selected);
        setWsd(selected);
      }}
    >
      <option value="wsd">Wave sound data</option>
      <option value="waves">Wave archives</option>
    </select>
  );

  return wsd ? (
    <WaveSoundDataView archive={archive} modeControl={modeControl} />
  ) : (
    <WavesView archive={archive} modeControl={modeControl} />
  );
}
