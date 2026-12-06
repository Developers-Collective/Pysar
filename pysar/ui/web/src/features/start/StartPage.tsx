import {
  type KeyboardEvent,
  type MouseEvent,
  type ReactElement,
  type ReactNode,
  type Ref,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import appIcon from "../../assets/pysar-256.png";
import { withKeys } from "../../core/commands/commandTable";
import { detectPlatform } from "../../core/common";
import { showError } from "../../core/pageErrors";
import { getRecoveries, openArchive } from "../../core/workspace/archiveHost";
import {
  BookIcon,
  NewsIcon,
  OpenFolderIcon,
  OpenIcon,
  PlusIcon,
  SearchIcon,
  SmallCloseIcon,
  TabsIcon,
} from "../../ui/icons";
import { PlatformBadge } from "../../ui/PlatformBadge";
import { requestNew } from "../newFiles/newFileHost";
import { restoreLastSession, sessionSize, useLastSession } from "./RestoreSession";
import styles from "./StartPage.module.css";
import {
  forgetRecent,
  getAppVersion,
  getRecents,
  onRecentsChanged,
  openFolder,
  openLink,
  openRecent,
} from "./startHost";
import {
  FILTER_FROM,
  filterRecents,
  middlePath,
  type RecentArchive,
  type RecentLine,
  recentLines,
  recentTitle,
  startTitle,
  versionLabel,
} from "./startModel";
import {
  FOLDER_DIALOG_FAILED,
  HOW_TO_OPEN,
  LEARN_LINKS,
  type LearnLink,
  NOTHING_OPENED,
  noRecentMatch,
  OPEN_DIALOG_FAILED,
  openFailed,
  RECOVERABLE,
  removeFailed,
  removeRecentLabel,
  removeRecentTitle,
  versionText,
} from "./startWords";

const LINK_ICONS: Record<string, ReactNode> = {
  Documentation: <BookIcon aria-hidden="true" />,
  "What's new": <NewsIcon aria-hidden="true" />,
};

/** Show archive opening actions, recent archives and learning resources. */
export function StartPage(): ReactElement {
  const ids = useId();
  const [recents, setRecents] = useState<RecentArchive[] | null>(null);
  const [recovered, setRecovered] = useState<readonly string[]>([]);
  const [version, setVersion] = useState<string | null>(null);
  const session = useLastSession();
  const openButton = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    let current = true;
    getRecents().then(
      found => {
        if (current) {
          setRecents(found);
        }
      },
      () => {
        if (current) {
          setRecents([]);
        }
      },
    );

    getRecoveries().then(
      found => {
        if (current) {
          setRecovered(found.map(each => each.path));
        }
      },
      () => {},
    );

    getAppVersion().then(
      found => {
        if (current) {
          setVersion(found);
        }
      },
      () => {},
    );

    const stop = onRecentsChanged(setRecents);

    return () => {
      current = false;
      stop();
    };
  }, []);

  const lines = useMemo(() => recents && recentLines(recents, recovered, detectPlatform()), [recents, recovered]);
  const title = recents ? startTitle(recents) : "Pysar";

  // A no-break space keeps the line's height until the version loads.
  const versionLine = version ? versionText(versionLabel(version)) : " ";

  const open = (): void => void openArchive().catch(error => showError(OPEN_DIALOG_FAILED, error));
  const openFolders = (): void => void openFolder().catch(error => showError(FOLDER_DIALOG_FAILED, error));
  const openLine = (line: RecentLine): void =>
    void openRecent(line.path).catch(error => showError(openFailed(line.name), error));

  const forget = (line: RecentLine, row: HTMLElement | null): void => {
    // Keep the focus in the list: on the next line, else the one before.
    const neighbour = row?.nextElementSibling ?? row?.previousElementSibling;
    (neighbour?.querySelector("button") ?? openButton.current)?.focus();
    setRecents(shown => shown && shown.filter(each => each.path !== line.path));
    void forgetRecent(line.path).catch(error => showError(removeFailed(line.name), error));
  };

  return (
    <div className={styles.page}>
      <div className={styles.panes}>
        <section className={styles.start} aria-labelledby={`${ids}-title`}>
          <header className={styles.identity}>
            <img className={styles.logo} src={appIcon} alt="" />
            {/* Hidden until the recents tell a first launch from a later one. */}
            <h1 id={`${ids}-title`} className={styles.title} data-pending={recents === null}>
              {title}
            </h1>
            <p className={styles.version}>{versionLine}</p>
          </header>
          <div className={styles.actions}>
            <Action
              ref={openButton}
              icon={<OpenIcon />}
              label="Open…"
              title={withKeys("Open…", "file.open")}
              onClick={open}
              primary
            />
            <Action
              icon={<OpenFolderIcon />}
              label="Open folder…"
              title={withKeys("Open folder…", "file.openFolder")}
              onClick={openFolders}
            />
            <Action
              icon={<PlusIcon />}
              label="New archive…"
              title={withKeys("New archive…", "file.newArchive")}
              onClick={() => requestNew("archive")}
            />
            {session && (
              <Action
                icon={<TabsIcon />}
                label="Restore previous session"
                aside={sessionSize(session)}
                onClick={restoreLastSession}
              />
            )}
          </div>
          <nav className={styles.links} aria-label="Learn">
            {LEARN_LINKS.map(link => (
              <a
                key={link.label}
                href={"help" in link ? `#${link.help}` : link.url}
                onClick={event => followLearnLink(event, link)}
              >
                {LINK_ICONS[link.label]}
                {link.label}
              </a>
            ))}
          </nav>
        </section>
        <section className={styles.recent} aria-labelledby={`${ids}-recent`}>
          <Recents ids={ids} lines={lines} onOpen={openLine} onForget={forget} />
        </section>
      </div>
    </div>
  );
}

// Documentation opens in the help window. What's new opens in the browser.
function followLearnLink(event: MouseEvent, link: LearnLink): void {
  event.preventDefault();

  const opening = "help" in link ? window.desktop.openHelp(link.help) : openLink(link.url);
  void opening.catch(error => showError(openFailed(link.label), error));
}

interface ActionProps {
  ref?: Ref<HTMLButtonElement>;
  icon: ReactNode;
  label: string;

  /** The tooltip with the action's label and keyboard shortcut. */
  title?: string;

  /** A muted value at the end of the line, like "3 tabs". */
  aside?: string;
  onClick: () => void;
  primary?: boolean;
}

function Action({ ref, icon, label, title, aside, onClick, primary }: ActionProps): ReactElement {
  return (
    <button
      ref={ref}
      type="button"
      className={styles.action}
      data-primary={primary || undefined}
      title={title}
      onClick={onClick}
    >
      <span className={styles.actionIcon} aria-hidden="true">
        {icon}
      </span>
      <span className={styles.actionLabel}>{label}</span>
      {aside && <span className={styles.actionAside}>{aside}</span>}
    </button>
  );
}

interface RecentListProps {
  lines: readonly RecentLine[];
  onOpen(line: RecentLine): void;
  onForget(line: RecentLine, row: HTMLElement | null): void;
}

interface RecentsProps extends Omit<RecentListProps, "lines"> {
  /** The page's useId prefix. The heading's ID is built from it. */
  ids: string;

  /** The recent lines, or null until the host has listed them. */
  lines: readonly RecentLine[] | null;
}

function Recents({ ids, lines, onOpen, onForget }: RecentsProps): ReactElement {
  const [query, setQuery] = useState("");
  const shown = useMemo(() => lines && filterRecents(lines, query), [lines, query]);
  const filtering = lines !== null && lines.length >= FILTER_FROM;

  const onFilterKeyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
    if (event.key === "Escape" && query) {
      event.preventDefault();
      setQuery("");
    }

    // Down moves to the first recent archive.
    if (event.key === "ArrowDown") {
      event.preventDefault();
      const section = event.currentTarget.closest("section");
      section?.querySelector<HTMLButtonElement>(`.${styles.open}`)?.focus();
    }
  };

  let body: ReactNode = null;
  if (lines?.length === 0) {
    body = (
      <div className={styles.empty}>
        <OpenIcon aria-hidden="true" />
        <p>
          <strong>{NOTHING_OPENED}</strong>
        </p>
        <p>{HOW_TO_OPEN}</p>
      </div>
    );
  } else if (shown?.length === 0) {
    body = <p className={styles.none}>{noRecentMatch(query.trim())}</p>;
  } else if (shown) {
    body = <RecentList lines={shown} onOpen={onOpen} onForget={onForget} />;
  }

  return (
    <>
      <div className={styles.recentHead}>
        <h2 id={`${ids}-recent`}>
          Recent
          {lines && lines.length > 0 && <span className={styles.count}>{lines.length}</span>}
        </h2>
        {filtering && (
          <label className={styles.filter}>
            <SearchIcon aria-hidden="true" />
            <input
              type="search"
              placeholder="Filter"
              aria-label="Filter recent archives"
              value={query}
              onChange={event => setQuery(event.target.value)}
              onKeyDown={onFilterKeyDown}
            />
          </label>
        )}
      </div>
      {body}
    </>
  );
}

function RecentList({ lines, onOpen, onForget }: RecentListProps): ReactElement {
  // Up and Down move between the lines. Delete takes one off the list.
  const onLineKeyDown = (event: KeyboardEvent<HTMLButtonElement>, line: RecentLine): void => {
    const row = event.currentTarget.closest("li");
    if (event.key === "Delete" || event.key === "Backspace") {
      event.preventDefault();
      onForget(line, row);
      return;
    }

    let next: Element | null | undefined;
    if (event.key === "ArrowDown") {
      next = row?.nextElementSibling;
    } else if (event.key === "ArrowUp") {
      next = row?.previousElementSibling;
    } else {
      return;
    }

    event.preventDefault();
    next?.querySelector("button")?.focus();
  };

  return (
    <ul className={styles.list}>
      {lines.map(line => (
        <li key={line.path} className={styles.row} data-missing={!line.exists || undefined}>
          <button
            type="button"
            className={styles.open}
            title={recentTitle(line)}
            onClick={() => onOpen(line)}
            onKeyDown={event => onLineKeyDown(event, line)}
          >
            <span className={styles.badge}>{line.platform && <PlatformBadge platform={line.platform} />}</span>
            <span className={styles.lines}>
              {/* Hide the game title when the file name needs the space. */}
              <span className={styles.first}>
                <span className={styles.name}>{line.name}</span>
                {line.game && <span className={styles.game}>{line.game}</span>}
              </span>
              <FolderPath path={line.folder} />
            </span>
            {line.recovered && (
              <span className={styles.flag} title={RECOVERABLE}>
                Recovered
              </span>
            )}
            {!line.exists && (
              <span className={styles.flag} data-kind="missing">
                Not found
              </span>
            )}
          </button>
          <button
            type="button"
            className={styles.remove}
            aria-label={removeRecentLabel(line.name)}
            title={removeRecentTitle()}
            onClick={event => onForget(line, event.currentTarget.closest("li"))}
          >
            <SmallCloseIcon aria-hidden="true" />
          </button>
        </li>
      ))}
    </ul>
  );
}

// One canvas measures the text of every FolderPath. undefined until the first
// measurement, null when the browser gives the canvas no 2D context.
let measuring: CanvasRenderingContext2D | null | undefined;

/** Shorten a folder path in the middle to fit its measured width and font. */
function FolderPath({ path }: { path: string }): ReactElement {
  const ref = useRef<HTMLSpanElement>(null);
  const [shown, setShown] = useState(path);

  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) {
      return;
    }

    let current = true;
    const fit = (): void => {
      measuring ??= document.createElement("canvas").getContext("2d");
      const canvas = measuring;
      const width = element.clientWidth;
      if (!current || !width || !canvas) {
        return;
      }

      const style = getComputedStyle(element);
      canvas.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;

      // Keep a pixel to spare. The canvas and the page may round a text's
      // width differently.
      setShown(middlePath(path, text => canvas.measureText(text).width <= width - 1));
    };

    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(element);
    void document.fonts.ready.then(fit);

    return () => {
      current = false;
      observer.disconnect();
    };
  }, [path]);

  return (
    <span ref={ref} className={styles.folder}>
      {shown}
    </span>
  );
}
