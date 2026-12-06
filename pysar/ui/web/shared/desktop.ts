import type { Settings } from "./settings";

// Title bar height in CSS pixels
export const TITLEBAR_HEIGHT = 38;

// Position of the 14 px fullscreen traffic lights. Keep this aligned with the
// native buttons placed by gui_lib.
export const MAC_WINDOW_BUTTON_POSITION = { x: 12, y: (TITLEBAR_HEIGHT - 14) / 2 };

/** Window focus and fullscreen state reported by the host. */
export interface WindowState {
  fullscreen: boolean;
  focused: boolean;
  trafficLightGap: number;
}

/** The app menu's anchor in CSS pixels from the page's top left. */
export interface MenuPosition {
  x: number;
  y: number;
}

/**
 * An item of gui_lib's app menu (window.menu), or a separator.
 *
 * The id is the item's path, like "1.2" for the third item of the second
 * item's submenu.
 */
export type MenuItem =
  | { separator: true }
  | {
      separator?: undefined;
      id: string;
      title: string;
      enabled: boolean;

      /** Shortcut string like "Ctrl+Shift+S". */
      shortcut: string | null;

      /**
       * A gui_lib edit role, such as "undo" or "copy" (execCommand names).
       * The page runs the command itself in a focused text field. Elsewhere the
       * item's ID runs the app's action.
       */
      role?: string;
      items?: MenuItem[];
    };

export type CaptionButton = "minimize" | "maximize" | "close";

/** A newer Pysar release on GitHub. */
export interface UpdateOffer {
  version: string;

  /** The running version. */
  current: string;

  /** The release's page URL. */
  url: string;

  /** The notes of every release above the running one, newest first. */
  releases: ReleaseNotes[];
}

/** A release's notes as its GitHub release page shows them. */
export interface ReleaseNotes {
  version: string;

  /** When it came out, like "2026-12-01". null when GitHub didn't say. */
  date: string | null;

  /** GitHub Markdown. */
  notes: string;
}

/**
 * The surface behind transparent page areas. "none" shows the window's solid
 * color and "clear" shows the desktop behind it.
 */
export type Backdrop = "none" | "clear";

/** The window chrome as gui_lib describes it (window.chrome). */
export interface WindowChrome {
  /** gui_lib's platform name: "win32", "macos" or "gtk". */
  platform: string;
  chrome: "custom" | "native";

  /**
   * Linux only. The caption buttons the desktop shows, per side. GNOME shows
   * only close.
   */
  captionButtons?: { left: CaptionButton[]; right: CaptionButton[] };

  /** Always includes "none". */
  backdrops: Backdrop[];
}

/**
 * Global window chrome, app menu and settings surface exposed on
 * window.desktop (implemented in src/core/desktop.ts).
 */
export interface Desktop {
  platform: string;

  /** Draw the app menu in the page and resolve once it closes. */
  showMenu(position: MenuPosition): Promise<void>;

  /** Empty where the OS shows a native menu bar (macOS) or on error. */
  getMenu(): Promise<MenuItem[]>;

  runMenuItem(id: string): Promise<void>;

  onMenuChange(listener: () => void): () => void;

  getWindowState(): Promise<WindowState>;

  getWindowChrome(): Promise<WindowChrome>;

  setBackdrop(backdrop: Backdrop): Promise<void>;

  onWindowStateChange(listener: (state: WindowState) => void): () => void;

  closeWindow(): Promise<void>;

  leaveFullScreen(): Promise<void>;

  /** Null from a host without settings. */
  getSettings(): Promise<Settings | null>;

  setSetting<K extends keyof Settings>(key: K, value: Settings[K]): Promise<void>;

  /** Share a live setting change with other open windows before saving. */
  shareSetting<K extends keyof Settings>(key: K, value: Settings[K]): Promise<void>;

  /** Another window changed a setting. */
  onSettingChanged(listener: (change: { key: keyof Settings; value: unknown }) => void): () => void;

  /** Open the settings window or bring it to the front. */
  openSettings(): Promise<void>;

  /** Open the help window at a page (like "about") or bring it to the front. */
  openHelp(page?: string): Promise<void>;

  /** "main" for an archives window, or when the host cannot report a role. */
  getWindowRole(): Promise<"main" | "settings" | "help">;

  /** Write an unhandled page error to Pysar's log file. */
  logPageError(message: string): Promise<void>;
}
