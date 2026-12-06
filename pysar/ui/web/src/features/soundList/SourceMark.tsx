import type { ArchiveDocument } from "../../../shared/archives";
import { labelText, monogram } from "../../core/workspace/archiveLabel";
import { GameIcon } from "../../ui/GameIcon";
import badge from "../../ui/PlatformBadge.module.css";
import styles from "../player/PlayerBar.module.css";
import { fromLabel, playingFrom } from "../player/playerWords";

type Source = Pick<ArchiveDocument, "title" | "subtitle" | "inner" | "qualifier" | "game" | "platform">;

/**
 * A button in the player bar that shows which archive the playing sound is
 * from. The button sits before the sound's name while another archive is in
 * front.
 *
 * The mark is the game's icon where there is one. Otherwise the mark is the
 * initials of the game or the archive's title, on the console's colour.
 *
 * Pressing the button calls onShow to jump to the sound in its archive's list.
 * Without onShow the button is disabled.
 */
export function SourceMark({ archive, onShow }: { archive: Source; onShow?(): void }) {
  const name = labelText(archive);
  const initials = (
    <span className={`${badge.tint} ${styles.monogram}`} data-platform={archive.platform}>
      {monogram(archive.game?.name ?? archive.title)}
    </span>
  );

  return (
    <button
      type="button"
      className={styles.source}
      disabled={!onShow}
      data-no-drag=""
      onClick={onShow}
      aria-label={fromLabel(name)}
      title={playingFrom(name, Boolean(onShow))}
    >
      <GameIcon game={archive.game} fallback={initials} />
    </button>
  );
}
