import type { PlayerSound } from "../../../shared/players";
import { useShowSound } from "../../ui/panel/PanelParts";
import styles from "./PlayerStage.module.css";

interface PlayerSoundLinkProps {
  archiveId: string;
  sound: PlayerSound;

  /** Whether to show only the name, like in a table with a column of IDs. */
  nameOnly?: boolean;
}

/**
 * A sound like "#117 SE_JUMP" that reveals the sound in the sound list. Without
 * a sound list to show it in, the sound reads as plain text.
 */
export function PlayerSoundLink({ archiveId, sound, nameOnly }: PlayerSoundLinkProps) {
  const showSound = useShowSound(archiveId);
  const text = (
    <>
      {!nameOnly && <span className={styles.linkId}>#{sound.soundId}</span>}
      <span className={styles.linkName}>{sound.name}</span>
    </>
  );

  if (!showSound) {
    return <span className={styles.soundText}>{text}</span>;
  }

  return (
    <button type="button" className={styles.soundLink} onClick={() => showSound(sound.soundId)}>
      {text}
    </button>
  );
}
