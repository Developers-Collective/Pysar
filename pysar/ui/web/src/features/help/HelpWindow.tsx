// The help window's page: the docs built into the page, the keyboard shortcuts
// from the command table and About Pysar. The sidebar lists and searches the
// pages. The island shows the open page under a bar with Back and Forward.

import { type ReactElement, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { matchesCombo } from "../../core/commands/commandTable";
import { errorDetails, errorMessage, isMac } from "../../core/common";
import { NotAvailableError } from "../../core/hostBridge";
import { showToast, Toasts } from "../../ui/notify/Toasts";
import { PanelWindow } from "../../ui/window/PanelWindow";
import { openLink } from "../start/startHost";
import { IMAGES, PAGES } from "./docs";
import { HelpArticle, HelpBar } from "./HelpArticle";
import { HelpSidebar } from "./HelpSidebar";
import { getHelpPage, onHelpPageRequested } from "./helpHost";
import { HELP_KEYS, pageFor, step, type Visits, visit } from "./helpModel";
import { LINK_FAILED } from "./helpWords";
import type { DocLinks } from "./Markdown";

const SHOWN = new Set(PAGES.map(page => page.id));

/** Browse and search the documentation shipped with this version. */
export function HelpWindow(): ReactElement {
  const mac = isMac();
  const [visits, setVisits] = useState<Visits>({ stack: [], at: -1 });

  // The heading to scroll to once the page shows. Setting a new object scrolls
  // again, even to the same heading.
  const [anchor, setAnchor] = useState<{ id: string } | null>(null);
  const body = useRef<HTMLDivElement>(null);

  const shownId = visits.stack[visits.at] ?? null;
  const page = shownId === null ? null : pageFor(PAGES, shownId);

  const open = useCallback((id: string, heading: string | null = null): void => {
    setVisits(visits => visit(visits, pageFor(PAGES, id).id));
    setAnchor(heading === null ? null : { id: heading });
  }, []);

  // The page the host opened the window at shows unless one is open already.
  const openFirst = useCallback((id: string | null): void => {
    setVisits(visits => (visits.at === -1 ? visit(visits, pageFor(PAGES, id).id) : visits));
  }, []);

  const go = useCallback((by: -1 | 1): void => {
    setVisits(visits => step(visits, by));
    setAnchor(null);
  }, []);

  useHostPages(openFirst, open);
  useHistoryKeys(mac, go);

  // A new page starts at its top, or at the heading a link named.
  useLayoutEffect(() => {
    const scroller = body.current;
    if (!scroller) {
      return;
    }

    const target = anchor && scroller.querySelector<HTMLElement>(`[id="${CSS.escape(anchor.id)}"]`);
    if (target) {
      target.scrollIntoView({ block: "start" });
    } else {
      scroller.scrollTop = 0;
    }
  }, [shownId, anchor]);

  const failed = useCallback((error: unknown): void => {
    showToast({ text: LINK_FAILED, error: true, details: errorDetails(error) ?? errorMessage(error) });
  }, []);

  const links = useMemo((): DocLinks | null => {
    if (!page) {
      return null;
    }

    const follow: DocLinks["follow"] = target => {
      if (target.kind === "web") {
        void openLink(target.url).catch(failed);
      } else if (target.kind === "page") {
        open(target.id, target.anchor);
      } else {
        setAnchor({ id: target.anchor });
      }
    };

    return { path: page.path, shown: SHOWN, images: IMAGES, follow };
  }, [page, open, failed]);

  return (
    <PanelWindow
      navLabel="Help pages"
      nav={<HelpSidebar shownId={page?.id ?? null} mac={mac} onOpen={open} />}
      label={page?.title}
      bar={<HelpBar visits={visits} page={page} onStep={go} />}
      bodyRef={body}
      overlay={<Toasts />}
    >
      {page && links && (
        <HelpArticle
          page={page}
          links={links}
          body={body}
          onOpen={open}
          onAnchor={id => setAnchor({ id })}
          onError={failed}
        />
      )}
    </PanelWindow>
  );
}

/**
 * Follow the pages that the host asks the window to show.
 *
 * first gets the page that the host opened the window at, once, or null when
 * the host doesn't name one. open gets each page that the host asks for while
 * the window is open, like Help > About Pysar.
 */
function useHostPages(first: (id: string | null) => void, open: (id: string) => void): void {
  useEffect(() => {
    const stop = onHelpPageRequested(id => open(id));
    let current = true;
    getHelpPage().then(
      id => {
        if (current) {
          first(id);
        }
      },
      (error: unknown) => {
        if (!(error instanceof NotAvailableError)) {
          console.error(error);
        }

        if (current) {
          first(null);
        }
      },
    );

    return () => {
      current = false;
      stop();
    };
  }, [first, open]);
}

/**
 * Step back and forth through the visited pages with the help window's keys,
 * Alt+Left and Alt+Right, and with the mouse's back and forward buttons.
 */
function useHistoryKeys(mac: boolean, go: (by: -1 | 1) => void): void {
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent): void {
      if (event.defaultPrevented) {
        return;
      }

      if (matchesCombo(event, HELP_KEYS.back, mac)) {
        event.preventDefault();
        go(-1);
      } else if (matchesCombo(event, HELP_KEYS.forward, mac)) {
        event.preventDefault();
        go(1);
      }
    }

    function onMouseUp(event: MouseEvent): void {
      if (event.button !== 3 && event.button !== 4) {
        return;
      }

      event.preventDefault();
      go(event.button === 3 ? -1 : 1);
    }

    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("mouseup", onMouseUp);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("mouseup", onMouseUp);
    };
  }, [mac, go]);
}
