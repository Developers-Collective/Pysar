import { type ReactNode, useMemo, useState } from "react";
import type { ArchiveDocument } from "../../shared/archives";
import { gameIconSource } from "../core/common";
import styles from "./GameIcon.module.css";

interface GameIconProps {
  game: ArchiveDocument["game"];
  size?: "small" | "heading" | "large";
  fallback?: ReactNode;
}

/** Show a game's icon, or fallback when it's missing or fails to load. */
export function GameIcon({ game, size = "small", fallback = null }: GameIconProps): ReactNode {
  const source = useMemo(() => gameIconSource(game?.icon), [game?.icon]);

  // Remember the failed URL so different artwork can still load later.
  const [failed, setFailed] = useState<string | null>(null);
  if (!source || source === failed) {
    return fallback;
  }

  return (
    <img
      className={styles.icon}
      data-game-icon=""
      data-size={size}
      src={source}
      alt=""
      aria-hidden="true"
      draggable={false}
      decoding="async"
      onError={() => setFailed(source)}
    />
  );
}
