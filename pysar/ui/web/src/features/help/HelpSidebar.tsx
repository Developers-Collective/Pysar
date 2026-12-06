import {
  Fragment,
  type ReactElement,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
  type RefObject,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { comboText, matchesCombo } from "../../core/commands/commandTable";
import { clamp } from "../../core/common";
import { SearchIcon, SmallCloseIcon } from "../../ui/icons";
import frame from "../../ui/window/PanelWindow.module.css";
import { PAGES } from "./docs";
import styles from "./HelpSidebar.module.css";
import { GROUPS, HELP_KEYS, type HelpPage, markedRuns } from "./helpModel";
import { noPageMatch } from "./helpWords";
import { type SearchMatch, searchMatches } from "./sectionsModel";

interface HelpSidebarProps {
  /** The page in the island, marked as the current one in the list. */
  shownId: string | null;
  mac: boolean;

  /** Open a page, at one of its headings when heading is given. */
  onOpen: (id: string, heading?: string) => void;
}

type RowProps = Pick<HelpSidebarProps, "shownId" | "onOpen">;

/**
 * Show the search field over the list of pages. Without a search, the list
 * shows every page under its group's title. While searching, it shows the
 * matching pages, each with up to three of its matching sections. The words of
 * the search are marked.
 *
 * Up and Down open the page above or below the shown one, in the list or in
 * the search field. Mod+F focuses the search from anywhere in the window.
 */
export function HelpSidebar({ shownId, mac, onOpen }: HelpSidebarProps): ReactElement {
  const [query, setQuery] = useState("");
  const search = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);

  const matches = useMemo(() => searchMatches(PAGES, query), [query]);

  useFindKey(search, mac);

  // Open the page one row below the shown one, or one row above when by is
  // -1. If the shown page isn't in the list, 1 opens the first row and -1
  // the last. focusRow moves the focus to the new page's row. The arrow keys
  // in the search field leave the focus in the field.
  const move = (by: -1 | 1, focusRow: boolean): void => {
    if (!matches.length) {
      return;
    }

    const at = matches.findIndex(match => match.page.id === shownId);
    const first = by === 1 ? 0 : matches.length - 1;
    const row = at === -1 ? first : clamp(at + by, 0, matches.length - 1);
    const next = matches[row]!.page;
    onOpen(next.id);
    if (focusRow) {
      list.current?.querySelector<HTMLElement>(`[data-page="${CSS.escape(next.id)}"]`)?.focus();
    }
  };

  const onSearchKey = (event: ReactKeyboardEvent<HTMLInputElement>): void => {
    if (event.key === "Enter" && matches[0]) {
      event.preventDefault();
      onOpen(matches[0].page.id);
    } else if (event.key === "Escape" && query) {
      // The first Esc clears the search. The next Esc closes the window.
      event.preventDefault();
      setQuery("");
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      move(event.key === "ArrowDown" ? 1 : -1, false);
    }
  };

  const onListKey = (event: ReactKeyboardEvent<HTMLDivElement>): void => {
    if (event.altKey || event.ctrlKey || event.metaKey) {
      return;
    }

    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      move(event.key === "ArrowDown" ? 1 : -1, true);
    }
  };

  const onClear = (): void => {
    setQuery("");
    search.current?.focus();
  };

  return (
    <>
      <div className={styles.search}>
        <SearchIcon aria-hidden="true" />
        <input
          ref={search}
          type="text"
          value={query}
          placeholder="Search help"
          aria-label="Search help"
          spellCheck={false}
          aria-controls="help-pages"
          onChange={event => setQuery(event.target.value)}
          onKeyDown={onSearchKey}
        />
        {query ? (
          <button type="button" className={styles.clear} aria-label="Clear the search" onClick={onClear}>
            <SmallCloseIcon aria-hidden="true" />
          </button>
        ) : (
          <kbd className={styles.shortcut} aria-hidden="true">
            {comboText(HELP_KEYS.find, mac)}
          </kbd>
        )}
      </div>
      <div ref={list} id="help-pages" className={frame.list} onKeyDown={onListKey}>
        {query ? (
          <SearchResults matches={matches} query={query} shownId={shownId} onOpen={onOpen} />
        ) : (
          <PageGroups shownId={shownId} onOpen={onOpen} />
        )}
      </div>
    </>
  );
}

/** List every page under its group's title, in sidebar order. */
function PageGroups({ shownId, onOpen }: RowProps): ReactElement[] {
  const groups = GROUPS.map(group => ({ group, pages: PAGES.filter(page => page.group === group.id) }));

  return groups
    .filter(({ pages }) => pages.length)
    .map(({ group, pages }) => (
      <div
        key={group.id}
        className={styles.group}
        role="group"
        aria-label={group.title ?? undefined}
        data-separated={group.id === "about" || undefined}
      >
        {group.title && <h3 className={styles.groupTitle}>{group.title}</h3>}
        {pages.map(page => (
          <PageRow key={page.id} page={page} shownId={shownId} onOpen={onOpen} />
        ))}
      </div>
    ));
}

interface SearchResultsProps extends RowProps {
  matches: readonly SearchMatch[];
  query: string;
}

/** List the pages that match the search, each over its sections that match. */
function SearchResults({ matches, query, shownId, onOpen }: SearchResultsProps): ReactNode {
  if (!matches.length) {
    return <p className={styles.none}>{noPageMatch(query.trim())}</p>;
  }

  return matches.map(({ page, headings }) => (
    <div key={page.id} className={styles.result}>
      <PageRow page={page} query={query} shownId={shownId} onOpen={onOpen} />
      {headings.map(heading => (
        <button
          key={heading.id}
          type="button"
          className={`${frame.item} ${styles.section}`}
          onClick={() => onOpen(page.id, heading.id)}
        >
          <Marked text={heading.text} query={query} />
        </button>
      ))}
    </div>
  ));
}

interface PageRowProps extends RowProps {
  page: HelpPage;

  /** The search whose words the row's label marks. */
  query?: string;
}

function PageRow({ page, query = "", shownId, onOpen }: PageRowProps): ReactElement {
  return (
    <button
      type="button"
      className={frame.item}
      data-page={page.id}
      aria-current={page.id === shownId ? "page" : undefined}
      onClick={() => onOpen(page.id)}
    >
      <Marked text={page.label} query={query} />
    </button>
  );
}

/** Show text with the words of the search query marked. */
function Marked({ text, query }: { text: string; query: string }): ReactElement {
  return (
    <span>
      {markedRuns(text, query).map((run, index) =>
        run.marked ? <mark key={index}>{run.text}</mark> : <Fragment key={index}>{run.text}</Fragment>,
      )}
    </span>
  );
}

/** Focus and select the search field when Mod+F is pressed in the window. */
function useFindKey(search: RefObject<HTMLInputElement | null>, mac: boolean): void {
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent): void {
      if (event.defaultPrevented || !matchesCombo(event, HELP_KEYS.find, mac)) {
        return;
      }

      event.preventDefault();
      search.current?.focus();
      search.current?.select();
    }

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [search, mac]);
}
