import { type CSSProperties, type ReactElement, type ReactNode, useLayoutEffect, useRef, useState } from "react";
import appIcon from "../assets/pysar.png";
import { withKeys } from "../core/commands/commandTable";
import { isMac } from "../core/common";
import type { Search } from "../core/search/soundSearch";
import { CaptionButtons, captionRoom, useCaptionLayout } from "../ui/caption/CaptionButtons";
import { FullscreenWindowControls } from "../ui/FullscreenWindowControls";
import { SettingsIcon } from "../ui/icons";
import { MenuBar } from "./MenuBar";
import { ArchiveSearch } from "./search/ArchiveSearch";
import type { SearchArchive } from "./search/searchTypes";
import styles from "./TitleBar.module.css";

interface TitleBarProps {
  /** The active tab's search text, such as "jump". */
  query: string;
  types?: number;
  onSearchChange(search: Search): void;

  /** The archive to search when building suggestions. */
  searchArchive?: SearchArchive | null;
  onOpenSettings(): void;
  searchDisabled?: boolean;

  /** Buttons left of Settings, like List all tabs. */
  corner?: ReactNode;

  /** Buttons after Settings at the title bar's end, like Update. */
  end?: ReactNode;
}

/** Arrange archive search and window controls around the supplied buttons. */
export function TitleBar({
  query,
  types,
  onSearchChange,
  searchArchive,
  onOpenSettings,
  searchDisabled,
  corner,
  end,
}: TitleBarProps): ReactElement {
  const mac = isMac();
  const caption = useCaptionLayout(mac);

  // The content keeps clear of the corner's buttons, however many show.
  const cornerGroup = useRef<HTMLDivElement>(null);
  const [cornerWidth, setCornerWidth] = useState(30);
  useLayoutEffect(() => {
    const element = cornerGroup.current!;
    const measure = (): void => setCornerWidth(element.offsetWidth);
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    measure();

    return () => observer.disconnect();
  }, []);

  // The menu bar's width in px with every title showing. The search field
  // gives way to that width before titles move into More.
  const [menusWidth, setMenusWidth] = useState(0);

  const room = {
    ...captionRoom(mac, caption),
    "--corner-width": `${cornerWidth}px`,
    "--menus-width": `${menusWidth}px`,
  } as CSSProperties;

  return (
    // data-window-controls centers the macOS traffic lights on this row
    // rather than the entire header area.
    <header className={styles.titlebar} aria-label="Title bar" data-window-controls style={room}>
      <div className={styles.content}>
        <div className={styles.menus}>
          {!mac && <img className={styles.appIcon} src={appIcon} alt="" />}
          {/* macOS has its own menu bar. */}
          {!mac && <MenuBar onMeasure={setMenusWidth} />}
        </div>
        <ArchiveSearch
          query={query}
          types={types}
          onSearchChange={onSearchChange}
          archive={searchArchive}
          disabled={searchDisabled}
        />
      </div>
      <div ref={cornerGroup} className={styles.corner}>
        {corner}
        <button
          type="button"
          className={styles.menuButton}
          aria-label="Settings"
          aria-haspopup="dialog"
          title={withKeys("Settings", "app.settings")}
          onClick={onOpenSettings}
        >
          <SettingsIcon width="20" height="20" />
        </button>
        {end}
      </div>
      {mac && <FullscreenWindowControls />}
      {/* Windows overlays native buttons here for Snap Layouts. */}
      {!mac && <CaptionButtons buttons={caption.left} side="left" />}
      {!mac && <CaptionButtons buttons={caption.right} side="right" />}
    </header>
  );
}
