import { useSyncExternalStore } from "react";
import type { Backdrop } from "../../../shared/desktop";
import { type ColorModeSetting, DEFAULT_SETTINGS, type Settings } from "../../../shared/settings";
import { type ColorMode, customThemeProperties } from "../../styles/customTheme";

// Wait 250 ms after the last slider or color picker change before saving.
const SAVE_DELAY = 250;

let current: Settings = DEFAULT_SETTINGS;

// Supported backdrops start with "none" until the host reports its choices.
let backdrops: readonly Backdrop[] = ["none"];
let backdrop: Backdrop | null = null;

// Follow OS appearance changes while the Mode setting is "system". The host
// decides what prefers-color-scheme reports in each webview by setting the
// native window theme.
const SYSTEM_DARK_QUERY = "(prefers-color-scheme: dark)";
const systemDark = typeof matchMedia === "function" ? matchMedia(SYSTEM_DARK_QUERY) : null;
let mode: ColorMode = resolveColorMode(current.colorMode, systemDark?.matches ?? true);

const listeners = new Set<() => void>();
const saves = new Map<keyof Settings, number>();

/** Resolve the Mode setting to light or dark. "system" follows systemIsDark. */
export function resolveColorMode(setting: ColorModeSetting, systemIsDark: boolean): ColorMode {
  if (setting === "light" || setting === "dark") {
    return setting;
  }

  return systemIsDark ? "dark" : "light";
}

function apply(settings: Settings): void {
  const root = document.documentElement;
  mode = resolveColorMode(settings.colorMode, systemDark?.matches ?? true);
  root.dataset.colorMode = mode;
  root.dataset.colorTheme = settings.colorTheme;

  // Computed custom colors override the stylesheet through inline properties.
  for (const [name, value] of Object.entries(customThemeProperties(settings.customGradient, mode))) {
    if (settings.colorTheme === "custom") {
      root.style.setProperty(name, value);
    } else {
      root.style.removeProperty(name);
    }
  }

  const seeThrough = settings.contentOpacity < 100 && backdrops.includes("clear");
  root.toggleAttribute("data-see-through", seeThrough);
  root.style.setProperty("--content-alpha", seeThrough ? String(settings.contentOpacity / 100) : "1");

  const wanted: Backdrop = seeThrough ? "clear" : "none";

  // Skip the first call because the host already set the initial backdrop.
  if (backdrop !== null && wanted !== backdrop) {
    void window.desktop.setBackdrop(wanted);
  }

  backdrop = wanted;
}

function update(settings: Settings): void {
  current = settings;
  apply(settings);
  for (const listener of listeners) {
    listener();
  }
}

/**
 * Apply the settings and follow their changes.
 */
export function loadSettings(): void {
  apply(current);
  systemDark?.addEventListener("change", () => update(current));
  window.desktop.onSettingChanged(({ key, value }) => {
    if (key in DEFAULT_SETTINGS) {
      update({ ...current, [key]: value });
    }
  });
  void window.desktop.getSettings().then(saved => {
    if (saved) {
      update({ ...DEFAULT_SETTINGS, ...saved });
    }
  });
  void window.desktop
    .getWindowChrome()
    .then(chrome => {
      backdrops = chrome.backdrops ?? ["none"];
      update(current);
    })
    .catch(() => {});
}

/**
 * Change a setting in this window and share it with the other windows. The
 * setting is saved once its value has stayed the same for SAVE_DELAY ms.
 */
export function changeSetting<K extends keyof Settings>(key: K, value: Settings[K]): void {
  update({ ...current, [key]: value });

  // Share slider changes immediately while delaying writes to preferences.
  void window.desktop.shareSetting(key, value);
  window.clearTimeout(saves.get(key));

  const save = window.setTimeout(() => {
    saves.delete(key);
    void window.desktop.setSetting(key, value);
  }, SAVE_DELAY);
  saves.set(key, save);
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/**
 * Return the current settings. The component renders again when a setting
 * changes in this window or another.
 */
export function useSettings(): Settings {
  return useSyncExternalStore(subscribe, () => current);
}

/** Return the page's current light or dark appearance. */
export function useColorMode(): ColorMode {
  return useSyncExternalStore(subscribe, () => mode);
}

/** Return the backdrops supported by this window. */
export function useBackdrops(): readonly Backdrop[] {
  return useSyncExternalStore(subscribe, () => backdrops);
}
