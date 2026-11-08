import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import type { CaptionButton } from "../../shared/desktop";
import { MenuIcon, SettingsIcon } from "../icons";
import { FullscreenWindowControls } from "./FullscreenWindowControls";
import { ArchiveSearch, type SearchArchive } from "./ArchiveSearch";
import { isMac, shortcut } from "../common";
import type { Search } from "../sounds/soundSearch";
import appIcon from "../assets/pysar.png";
import styles from "./TitleBar.module.css";

interface TitleBarProps {
  /** The active tab's search (soundSearch.ts) */
  query: string;
  types?: number;
  onSearchChange(search: Search): void;
  /** For the search suggestions */
  searchArchive?: SearchArchive | null;
  onOpenSettings(): void;
  searchDisabled?: boolean;
  /** Shown right of the search field, like the safe mode switch */
  beside?: ReactNode;
  /** Buttons left of the settings button, like List All Tabs */
  corner?: ReactNode;
  /** After the settings button, at the title bar's end, like Update Pysar */
  end?: ReactNode;
}

// Windows always has all three on the right. Linux desktops choose their own and the shell
// reports them. GNOME shows only close and elementary puts it on the left.
const DEFAULT_CAPTION: { left: CaptionButton[]; right: CaptionButton[] } = { left: [], right: ["minimize", "maximize", "close"] };
const CAPTION_LABELS: Record<CaptionButton, string> = { minimize: "Minimize", maximize: "Maximize", close: "Close" };

export function useCaptionLayout(mac: boolean) {
  const [layout, setLayout] = useState(DEFAULT_CAPTION);
  useEffect(() => {
    if (mac) return;
    let active = true;
    void window.desktop.getWindowChrome().then((chrome) => {
      if (active && chrome.captionButtons) setLayout(chrome.captionButtons);
    }).catch(() => {});
    return () => { active = false; };
  }, [mac]);
  return layout;
}

// Width of a caption button group. Windows buttons are 46px and touch. Linux ones are 24px
// circles 10px apart with 10px padding.
export function captionWidth(count: number): number {
  if (count === 0) return 0;
  return window.desktop.platform === "win32" ? count * 46 : count * 24 + (count - 1) * 10 + 20;
}

/** CSS variables that keep title bar content clear of the caption buttons. Only used with custom chrome. */
export function captionRoom(mac: boolean, caption: { left: CaptionButton[]; right: CaptionButton[] }): CSSProperties {
  return {
    "--caption-left-room": `${mac ? 0 : captionWidth(caption.left.length)}px`,
    "--caption-right-room": `${mac ? 0 : captionWidth(caption.right.length)}px`,
  } as CSSProperties;
}

export function CaptionButtons({ buttons, side }: { buttons: CaptionButton[]; side: "left" | "right" }) {
  if (buttons.length === 0) return null;
  return (
    <div className={`${styles.caption} ${side === "left" ? styles.captionLeft : styles.captionRight}`}>
      {buttons.map((name) => (
        <button key={name} type="button" data-caption={name} aria-label={CAPTION_LABELS[name]} title={CAPTION_LABELS[name]}>
          <CaptionIcon name={name} />
        </button>
      ))}
    </div>
  );
}

// GTK-style symbolic icons. On Windows the shell paints native buttons over these.
function CaptionIcon({ name }: { name: CaptionButton }) {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true">
      {name === "minimize" && <path d="M4 11.5h8" />}
      {name === "maximize" && <path className={styles.maximizeIcon} d="M4.5 4.5h7v7h-7z" />}
      {name === "maximize" && <path className={styles.restoreIcon} d="M6.5 4.5h5v5M4.5 6.5h5v5h-5z" />}
      {name === "close" && <path d="m4.5 4.5 7 7m0-7-7 7" />}
    </svg>
  );
}

export function TitleBar({ query, types, onSearchChange, searchArchive, onOpenSettings, searchDisabled, beside, corner, end }: TitleBarProps) {
  const mac = isMac();
  const caption = useCaptionLayout(mac);
  // The content keeps clear of the corner's buttons, however many show
  const cornerGroup = useRef<HTMLDivElement>(null);
  const [cornerWidth, setCornerWidth] = useState(30);
  useLayoutEffect(() => {
    const element = cornerGroup.current!;
    const measure = () => setCornerWidth(element.offsetWidth);
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    measure();
    return () => observer.disconnect();
  }, []);
  const room = { ...captionRoom(mac, caption), "--corner-width": `${cornerWidth}px` } as CSSProperties;
  const button = useRef<HTMLButtonElement>(null);
  const opening = useRef(false);
  const [menuOpen, setMenuOpen] = useState(false);

  async function openMenu() {
    if (!button.current || opening.current) return;
    const bounds = button.current.getBoundingClientRect();
    opening.current = true;
    setMenuOpen(true);
    try {
      await window.desktop.showMenu({ x: bounds.left, y: bounds.bottom });
    } finally {
      opening.current = false;
      setMenuOpen(false);
      button.current?.focus();
    }
  }

  useEffect(() => {
    if (mac) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "F10" && !event.shiftKey && !event.ctrlKey && !event.altKey && !event.metaKey) {
        event.preventDefault();
        button.current?.focus();
        button.current?.click();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [mac]);

  return (
    // data-window-controls: the macOS traffic lights center on this row, not the whole top block
    <header className={styles.titlebar} aria-label="Title bar" data-window-controls style={room}>
      <div className={styles.content}>
        <div className={styles.menus}>
          {!mac && <img className={styles.appIcon} src={appIcon} alt="" />}
          {!mac && <span className={styles.appTitle}>Pysar</span>}
          {!mac && (
            <button
              ref={button}
              type="button"
              className={styles.menuButton}
              aria-label="Application menu"
              aria-haspopup="menu"
              // menuState ignores focus on data-app-menu. Edit roles keep targeting the previous text field.
              data-app-menu
              aria-expanded={menuOpen}
              title="Application menu (F10)"
              onClick={() => void openMenu()}
              onKeyDown={(event) => {
                if (event.key === "ArrowDown") {
                  event.preventDefault();
                  void openMenu();
                }
              }}
            >
              <MenuIcon width="16" height="16" />
            </button>
          )}
        </div>
        <ArchiveSearch query={query} types={types} onSearchChange={onSearchChange} archive={searchArchive} disabled={searchDisabled} />
        {/* Stays clear of the settings and caption buttons positioned over this side */}
        <div className={styles.beside}>{beside}</div>
      </div>
      <div ref={cornerGroup} className={styles.corner}>
        {corner}
        <button
          type="button"
          className={styles.menuButton}
          aria-label="Settings"
          aria-haspopup="dialog"
          title={`Settings (${shortcut(",")})`}
          onClick={onOpenSettings}
        >
          <SettingsIcon width="20" height="20" />
        </button>
        {end}
      </div>
      {mac && <FullscreenWindowControls />}
      {/* On Windows the shell paints native buttons over these (Snap Layouts). Elsewhere they're plain buttons. */}
      {!mac && <CaptionButtons buttons={caption.left} side="left" />}
      {!mac && <CaptionButtons buttons={caption.right} side="right" />}
    </header>
  );
}
