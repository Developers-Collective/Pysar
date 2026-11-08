import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { UpdateOffer } from "../../shared/desktop";
import { UpdateIcon } from "../icons";
import { showError } from "./ArchiveErrors";
import { closePageMenus, onClosePageMenus } from "./menuState";
import styles from "./UpdateButton.module.css";
import layer from "./TabSearch.module.css";

/** Update Pysar at the title bar's end, while GitHub has a newer release (pysar/ui/app/updates.py).

    A pill with the words where there's room, the icon alone where the title bar is narrow. Its
    panel tells the versions and the release notes, with Download, Skip This Version and Later. */
export function UpdateButton() {
  const [offer, setOffer] = useState<UpdateOffer | null>(null);
  const [panel, setPanel] = useState<{ top: number; right: number } | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    let current = true;
    void window.desktop.getUpdate().then(found => { if (current) setOffer(found); }, () => {});
    const stop = window.desktop.onUpdateChanged(found => setOffer(found));
    return () => { current = false; stop(); };
  }, []);
  useEffect(() => onClosePageMenus(() => setPanel(null)), []);
  useLayoutEffect(() => {
    if (panel && dialog.current && !dialog.current.open) dialog.current.showModal();
  }, [panel]);
  if (!offer) return null;

  const close = () => {
    dialog.current?.close();
    setPanel(null);
    button.current?.focus();
  };
  const run = (action: () => Promise<void>, failed: string) => {
    close();
    void action().catch(error => showError(failed, error));
  };
  return <>
    <button ref={button} type="button" className={styles.update} aria-haspopup="dialog" aria-expanded={panel !== null}
      aria-label={`Update to ${offer.version}`} title="View update"
      onClick={() => {
        if (panel) return close();
        const bounds = button.current?.getBoundingClientRect();
        if (!bounds) return;
        closePageMenus();
        setPanel({ top: bounds.bottom + 6, right: Math.max(8, window.innerWidth - bounds.right) });
      }}>
      <UpdateIcon width="18" height="18" />
      <span className={styles.label}>Update</span>
    </button>
    {panel && <dialog ref={dialog} className={layer.layer} aria-label="Update"
      onCancel={event => { event.preventDefault(); close(); }}
      onClick={event => { if (event.target === event.currentTarget) close(); }}>
      <div className={`${layer.panel} ${styles.panel}`} style={{ top: panel.top, right: panel.right }}>
        <h2 className={styles.title}>Version {offer.version}</h2>
        <p className={styles.current}>Current version: {offer.current}</p>
        {offer.notes && <div className={styles.notes} tabIndex={0} aria-label="Release notes">{offer.notes.trim()}</div>}
        <div className={styles.actions}>
          <button type="button" className={styles.secondary} onClick={() => run(() => window.desktop.skipUpdate(), "Couldn't skip this version")}>
            Skip version
          </button>
          <button type="button" className={styles.secondary} onClick={close}>Dismiss</button>
          <button type="button" className={styles.primary} autoFocus
            onClick={() => run(() => window.desktop.openUpdate(), "Couldn't open the release page")}>View release</button>
        </div>
      </div>
    </dialog>}
  </>;
}
