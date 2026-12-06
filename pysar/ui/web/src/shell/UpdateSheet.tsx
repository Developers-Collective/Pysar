import { type ReactElement, type SyntheticEvent, useId, useLayoutEffect, useMemo, useRef } from "react";
import type { UpdateOffer } from "../../shared/desktop";
import { closePageMenus } from "../core/menuState";
import { showError } from "../core/pageErrors";
import { type DocLinks, Markdown } from "../features/help/Markdown";
import { parseMarkdown } from "../features/help/markdownModel";
import { openLink } from "../features/start/startHost";
import kit from "../ui/sheet/Sheet.module.css";
import { openUpdate, skipUpdate } from "./shellHost";
import {
  currentVersion,
  OPEN_LINK_FAILED,
  OPEN_RELEASE_FAILED,
  releaseTitle,
  SKIP_UPDATE_FAILED,
  updateTitle,
} from "./shellWords";
import styles from "./UpdateSheet.module.css";

// Release notes open their web links in the browser. They aren't a doc of
// the help window, so their other links lead nowhere and their images show
// as their alt text.
const RELEASE_LINKS: DocLinks = {
  path: "",
  shown: new Set(),
  images: {},
  follow: target => {
    if (target.kind === "web") {
      void openLink(target.url).catch((error: unknown) => showError(OPEN_LINK_FAILED, error));
    }
  },
};

/**
 * Show the release notes of every release newer than the running Pysar.
 *
 * Releases appear newest first, as written on GitHub. A release without
 * notes gets no section. View release opens the newest release's download
 * page.
 */
export function UpdateSheet({ offer, onClose }: { offer: UpdateOffer; onClose(): void }): ReactElement {
  const layer = useRef<HTMLDialogElement>(null);
  const primary = useRef<HTMLButtonElement>(null);
  const id = useId();

  const releases = useMemo(
    () =>
      offer.releases
        .map(release => ({ ...release, blocks: parseMarkdown(release.notes) }))
        .filter(release => release.blocks.length > 0),
    [offer],
  );

  // showModal() focuses the first link in the notes and scrolls to it. The
  // notes start at the top with View release focused instead.
  useLayoutEffect(() => {
    closePageMenus();

    const element = layer.current;
    if (element && !element.open) {
      element.showModal();
    }

    primary.current?.focus();
  }, []);

  const run = (action: () => Promise<void>, failed: string): void => {
    onClose();
    void action().catch((error: unknown) => showError(failed, error));
  };

  const onCancel = (event: SyntheticEvent<HTMLDialogElement>): void => {
    event.preventDefault();
    onClose();
  };

  return (
    <dialog ref={layer} className={kit.layer} aria-labelledby={`${id}-title`} onCancel={onCancel}>
      <div className={kit.scrim} onClick={onClose} />
      <section className={kit.sheet} data-size="lg" data-scroll>
        <header className={kit.header}>
          <h2 id={`${id}-title`} className={kit.title}>
            {updateTitle(offer.version)}
          </h2>
          <p className={kit.route}>{currentVersion(offer.current)}</p>
        </header>

        <div className={`${kit.body} ${styles.notes}`} tabIndex={0} aria-label="Release notes">
          {releases.map(release => (
            <section key={release.version} className={styles.release} aria-label={release.version}>
              {releases.length > 1 && <h3 className={styles.version}>{releaseTitle(release.version, release.date)}</h3>}
              <Markdown blocks={release.blocks} links={RELEASE_LINKS} />
            </section>
          ))}
        </div>

        <footer className={kit.footer}>
          <button type="button" className={kit.button} onClick={() => run(skipUpdate, SKIP_UPDATE_FAILED)}>
            Skip version
          </button>
          <div className={kit.actions}>
            <button type="button" className={kit.button} onClick={onClose}>
              Later
            </button>
            <button
              ref={primary}
              type="button"
              className={kit.primary}
              onClick={() => run(openUpdate, OPEN_RELEASE_FAILED)}
            >
              View release
            </button>
          </div>
        </footer>
      </section>
    </dialog>
  );
}
