import { useEffect, useState } from "react";
import { plural } from "../common";
import { TabsIcon } from "../icons";
import { showError } from "./ArchiveErrors";
import styles from "./TitleBar.module.css";

/** The title bar's Restore Previous Session button. Shows while the last run's tabs can still
    be opened again, with their count. */
export function RestoreSession() {
  const [offer, setOffer] = useState<{ tabs: number; windows: number } | null>(null);
  useEffect(() => {
    let current = true;
    void window.desktop.getLastSession().then(found => { if (current) setOffer(found); }, () => {});
    return () => { current = false; };
  }, []);
  if (!offer) return null;
  const what = `${plural(offer.tabs, "tab")}${offer.windows > 1 ? ` in ${plural(offer.windows, "window")}` : ""}`;
  return <button type="button" className={`${styles.menuButton} ${styles.restore}`} aria-label={`Restore the previous session: ${what}`}
    title={`Restore the previous session\n${what}`}
    onClick={() => {
      setOffer(null);
      void window.desktop.restoreLastSession().catch(error => showError("Couldn't restore the previous session", error));
    }}>
    <TabsIcon width="20" height="20" />
    <span className={styles.restoreCount} aria-hidden="true">{offer.tabs}</span>
  </button>;
}
