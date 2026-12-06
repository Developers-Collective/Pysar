import type { ReactElement } from "react";
import { BackIcon, ForwardIcon } from "../ui/icons";
import styles from "./NavigationControls.module.css";

/** Navigation between the sound list and its last opened sequence. */
export interface ArchiveNavigation {
  canGoBack: boolean;
  canGoForward: boolean;
  goBack(): void;
  goForward(): void;
}

interface NavigationControlsProps {
  navigation?: ArchiveNavigation;
}

/** Show Back and Forward buttons. Both are disabled without navigation. */
export function NavigationControls({ navigation }: NavigationControlsProps): ReactElement {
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
