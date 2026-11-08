import { useContext } from "react";
import type { ArchiveDocument, SoundRow } from "../../shared/archives";
import { breakable } from "./InspectorParts";
import { RevealSoundContext } from "./revealSound";
import view from "./StreamView.module.css";
import styles from "./SoundName.module.css";

/** An inspector's title. Pressing it reveals the sound in the list (revealSound.ts). The text
    stays selectable, and a press that selected some text doesn't reveal. */
export function InspectorSoundName({ archive, sound }: { archive: ArchiveDocument; sound: SoundRow }) {
  const reveal = useContext(RevealSoundContext);
  const name = breakable(sound.name);
  if (!reveal) return <h3 className={view.name}>{name}</h3>;
  return <h3 className={view.name}>
    <span className={styles.reveal} role="button" tabIndex={0}
      onClick={() => { if (!window.getSelection()?.toString()) reveal(archive.id, sound); }}
      onKeyDown={event => {
        if (event.key !== "Enter" && event.key !== " ") return;
        event.preventDefault();
        if (!event.repeat) reveal(archive.id, sound);
      }}>{name}</span>
  </h3>;
}
