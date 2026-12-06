// The open Help page in the island. The island's bar has Back and Forward and
// the page's place in the docs. The article has the page's title, its content
// and the links to the pages before and after it, with an outline beside it.

import { type ReactElement, type RefObject, useMemo } from "react";
import { ChevronLeftIcon, ChevronRightIcon } from "../../ui/icons";
import { AboutPage } from "../about/AboutPage";
import { PAGES } from "./docs";
import styles from "./HelpArticle.module.css";
import { HelpOutline } from "./HelpOutline";
import { ABOUT, adjacentPages, GROUPS, type HelpPage, SHORTCUTS, type Visits } from "./helpModel";
import { BACK, backHint, FORWARD, forwardHint, nextPage, previousPage } from "./helpWords";
import { type DocLinks, Markdown } from "./Markdown";
import type { Block } from "./markdownModel";
import { ShortcutGroups } from "./ShortcutGroups";
import { pageOutline, showsOutline } from "./sectionsModel";

interface HelpBarProps {
  visits: Visits;

  /** The open page, or null before the first one shows. */
  page: HelpPage | null;
  onStep: (by: -1 | 1) => void;
}

/**
 * Show Back and Forward through the visited pages, then the open page's place
 * in the docs: its group, if any, and its name.
 */
export function HelpBar({ visits, page, onStep }: HelpBarProps): ReactElement {
  const group = page ? GROUPS.find(each => each.id === page.group)?.title : null;

  return (
    <>
      <div className={styles.history}>
        <button
          type="button"
          className={styles.step}
          aria-label={BACK}
          title={backHint()}
          disabled={visits.at <= 0}
          onClick={() => onStep(-1)}
        >
          <ChevronLeftIcon />
        </button>
        <button
          type="button"
          className={styles.step}
          aria-label={FORWARD}
          title={forwardHint()}
          disabled={visits.at >= visits.stack.length - 1}
          onClick={() => onStep(1)}
        >
          <ChevronRightIcon />
        </button>
      </div>
      {page && (
        <p className={styles.crumbs}>
          {group && <span className={styles.crumbGroup}>{group}</span>}
          {group && <span aria-hidden="true">›</span>}
          <span className={styles.crumbPage}>{page.label}</span>
        </p>
      )}
    </>
  );
}

interface HelpArticleProps {
  page: HelpPage;
  links: DocLinks;

  /** The island's body that the page scrolls in. The outline follows it. */
  body: RefObject<HTMLDivElement | null>;

  /** Open a page, at one of its headings when heading is given. */
  onOpen: (id: string, heading?: string) => void;

  /** Scroll the open page to the heading with this id. */
  onAnchor: (id: string) => void;

  /** Report a link or a command that failed to open. */
  onError: (error: unknown) => void;
}

/**
 * Show the open page as an article: its title, its content and the links to
 * the documentation pages before and after it. Where the island is wide enough,
 * the outline of the page's sections sits beside the article. About brings its
 * own heading and has no links or outline.
 */
export function HelpArticle({ page, links, body, onOpen, onAnchor, onError }: HelpArticleProps): ReactElement {
  const outline = useMemo(() => (showsOutline(page) ? pageOutline(page) : null), [page]);
  const isDoc = page.id !== ABOUT;

  return (
    <div className={styles.page} data-outlined={outline ? true : undefined}>
      <article className={styles.article}>
        {isDoc && <h1 className={styles.title}>{page.title}</h1>}
        <PageContent page={page} links={links} onOpen={onOpen} onError={onError} />
        {isDoc && <Pager page={page} onOpen={onOpen} />}
      </article>
      {outline && <HelpOutline className={styles.outline} items={outline} body={body} onPick={onAnchor} />}
    </div>
  );
}

type ContentProps = Pick<HelpArticleProps, "page" | "links" | "onOpen" | "onError">;

/** Show the page's content: About, the shortcut list or the doc's Markdown. */
function PageContent({ page, links, onOpen, onError }: ContentProps): ReactElement {
  if (page.id === ABOUT) {
    return <AboutPage onHelp={id => onOpen(id)} onError={onError} />;
  }

  // The command table supplies this platform's keys after the doc's intro.
  if (page.id === SHORTCUTS) {
    return (
      <>
        <Markdown blocks={introOf(page)} links={links} />
        <ShortcutGroups />
      </>
    );
  }

  return <Markdown blocks={page.blocks} links={links} />;
}

/** Show the links to the documentation pages before and after the open one. */
function Pager({ page, onOpen }: Pick<HelpArticleProps, "page" | "onOpen">): ReactElement | null {
  const { previous, next } = adjacentPages(PAGES, page.id);
  if (!previous && !next) {
    return null;
  }

  return (
    <nav className={styles.pager} aria-label="Previous and next pages">
      {previous && (
        <button
          type="button"
          className={styles.previous}
          aria-label={previousPage(previous.label)}
          onClick={() => onOpen(previous.id)}
        >
          <span aria-hidden="true">←</span>
          <span className={styles.pageName}>{previous.label}</span>
        </button>
      )}
      {next && (
        <button type="button" className={styles.next} aria-label={nextPage(next.label)} onClick={() => onOpen(next.id)}>
          <span className={styles.pageName}>{next.label}</span>
          <span aria-hidden="true">→</span>
        </button>
      )}
    </nav>
  );
}

/** Return a page's blocks before its first heading, or all if it has none. */
function introOf(page: HelpPage): Block[] {
  const at = page.blocks.findIndex(block => block.type === "heading");
  return at === -1 ? page.blocks : page.blocks.slice(0, at);
}
