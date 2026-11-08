import type { ArchiveDocument } from "../../shared/archives";
import { labelText, monogram } from "../shell/archiveLabel";
import { GameIcon } from "../shell/GameIcon";
import badge from "../shell/PlatformBadge.module.css";
import styles from "./PlayerBar.module.css";

type Source = Pick<ArchiveDocument, "title" | "subtitle" | "inner" | "qualifier" | "game" | "platform">;

/** Where the playing sound is from, before its name while another archive is in front.

    The game's icon where there is one. Otherwise the game's initials on its console's color,
    which every archive has. onShow jumps to the sound in its archive's list. */
export function SourceMark({ archive, onShow }: { archive: Source; onShow?(): void }) {
  const name = labelText(archive);
  const initials = <span className={`${badge.tint} ${styles.monogram}`} data-platform={archive.platform}>{monogram(archive.game?.name ?? archive.title)}</span>;
  return <button type="button" className={styles.source} disabled={!onShow} data-no-drag="" onClick={onShow}
    aria-label={`From ${name}`} title={`Playing from ${name}${onShow ? "\nClick to show it in its list" : ""}`}>
    <GameIcon game={archive.game} fallback={initials} />
  </button>;
}
