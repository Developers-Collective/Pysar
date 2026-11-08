import { useMemo, useState, type ReactNode } from "react";
import type { ArchiveDocument } from "../../shared/archives";
import { gameIconSource } from "./iconSource";
import styles from "./GameIcon.module.css";

/** The game's icon. fallback shows instead when there's none or it doesn't load. */
export function GameIcon({ game, size = "small", fallback = null }: {
  game: ArchiveDocument["game"]; size?: "small" | "heading" | "large"; fallback?: ReactNode;
}) {
  const source = useMemo(() => gameIconSource(game?.icon), [game?.icon]);
  const [failed, setFailed] = useState<string | null>(null);
  if (!source || source === failed) return fallback;
  return <img className={styles.icon} data-game-icon="" data-size={size} src={source} alt="" aria-hidden="true"
    draggable={false} decoding="async" onError={() => setFailed(source)} />;
}
