import { BackIcon, ForwardIcon } from "../icons";
import styles from "./NavigationControls.module.css";

export interface ArchiveNavigation {
  canGoBack: boolean;
  canGoForward: boolean;
  goBack(): void;
  goForward(): void;
}

interface NavigationControlsProps {
  navigation?: ArchiveNavigation;
}

export function NavigationControls({ navigation }: NavigationControlsProps) {
  return (
    <div className={styles.controls}>
      <button
        type="button"
        className={styles.button}
        aria-label="Back"
        title="Back"
        disabled={!navigation?.canGoBack}
        onClick={() => navigation?.goBack()}
      >
        <BackIcon width="20" height="20" />
      </button>
      <button
        type="button"
        className={styles.button}
        aria-label="Forward"
        title="Forward"
        disabled={!navigation?.canGoForward}
        onClick={() => navigation?.goForward()}
      >
        <ForwardIcon width="20" height="20" />
      </button>

    </div>
  );
}
