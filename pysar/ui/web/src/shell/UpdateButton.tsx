import { type ReactElement, useEffect, useRef, useState } from "react";
import type { UpdateOffer } from "../../shared/desktop";
import { UpdateIcon } from "../ui/icons";
import { updateLabel } from "../ui/shellWords";
import { getUpdate, onUpdateChanged, onUpdateRequested } from "./shellHost";
import styles from "./UpdateButton.module.css";
import { UpdateSheet } from "./UpdateSheet";

/**
 * Show an Update button while the host offers a newer release.
 *
 * The button opens the release notes. Check for updates opens them too when
 * it finds a release. Narrow title bars show only the button's icon.
 */
export function UpdateButton(): ReactElement | null {
  const [offer, setOffer] = useState<UpdateOffer | null>(null);
  const [shown, setShown] = useState<UpdateOffer | null>(null);
  const button = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    let current = true;
    void getUpdate().then(
      found => {
        if (current) {
          setOffer(found);
        }
      },
      () => {},
    );

    const stopChanges = onUpdateChanged(found => setOffer(found));
    const stopRequests = onUpdateRequested(found => {
      setOffer(found);
      setShown(found);
    });

    return () => {
      current = false;
      stopChanges();
      stopRequests();
    };
  }, []);

  const close = (): void => {
    setShown(null);
    button.current?.focus();
  };

  return (
    <>
      {offer && (
        <button
          ref={button}
          type="button"
          className={styles.update}
          aria-haspopup="dialog"
          aria-expanded={shown !== null}
          aria-label={updateLabel(offer.version)}
          title="View update"
          onClick={() => setShown(offer)}
        >
          <UpdateIcon width="18" height="18" />
          <span className={styles.label}>Update</span>
        </button>
      )}
      {shown && <UpdateSheet offer={shown} onClose={close} />}
    </>
  );
}
