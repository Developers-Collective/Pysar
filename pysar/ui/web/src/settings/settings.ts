// The page's settings store. Loaded from the host once, changed here and saved back.
// Components read it with useSettings. apply() puts the settings into effect on the page.
import { useSyncExternalStore } from "react";
import type { Backdrop } from "../../shared/desktop";
import { DEFAULT_SETTINGS, type Settings } from "../../shared/settings";
import { customThemeProperties } from "../styles/customTheme";

// Sliders and color pickers fire many times a second. Save only after this much quiet (ms).
const SAVE_DELAY = 250;

let current: Settings = DEFAULT_SETTINGS;
// From window.chrome. Only "none" until it answers.
let backdrops: readonly Backdrop[] = ["none"];
let backdrop: Backdrop | null = null;
const listeners = new Set<() => void>();
const saves = new Map<keyof Settings, number>();

function apply(settings: Settings): void {
  const root = document.documentElement;
  root.dataset.colorTheme = settings.colorTheme;
  // The custom theme is computed. Its properties go inline on <html>.
  for (const [name, value] of Object.entries(customThemeProperties(settings.customGradient))) {
    if (settings.colorTheme === "custom") root.style.setProperty(name, value);
    else root.style.removeProperty(name);
  }

  const seeThrough = settings.contentOpacity < 100 && backdrops.includes("clear");
  root.toggleAttribute("data-see-through", seeThrough);
  root.style.setProperty("--content-alpha", seeThrough ? String(settings.contentOpacity / 100) : "1");

  const wanted: Backdrop = seeThrough ? "clear" : "none";
  // Skip the first call: the host set the initial backdrop (pysar/ui/app/settings.py)
  if (backdrop !== null && wanted !== backdrop) void window.desktop.setBackdrop(wanted);
  backdrop = wanted;
}

function update(settings: Settings): void {
  current = settings;
  apply(settings);
  for (const listener of listeners) listener();
}

// The host answers both requests before the window appears. The defaults never flash.
export function loadSettings(): void {
  apply(current);
  window.desktop.onSettingChanged(({ key, value }) => {
    if (key in DEFAULT_SETTINGS) update({ ...current, [key]: value });
  });
  void window.desktop.getSettings().then((saved) => {
    if (saved) update({ ...DEFAULT_SETTINGS, ...saved });
  });
  void window.desktop.getWindowChrome().then((chrome) => {
    backdrops = chrome.backdrops ?? ["none"];
    update(current);
  }).catch(() => {});
}

export function changeSetting<K extends keyof Settings>(key: K, value: Settings[K]): void {
  update({ ...current, [key]: value });
  // Other windows update live while a slider moves. Saving waits for SAVE_DELAY.
  void window.desktop.shareSetting(key, value);
  window.clearTimeout(saves.get(key));
  saves.set(key, window.setTimeout(() => {
    saves.delete(key);
    void window.desktop.setSetting(key, value);
  }, SAVE_DELAY));
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useSettings(): Settings {
  return useSyncExternalStore(subscribe, () => current);
}

/** The backdrops the window supports on this system */
export function useBackdrops(): readonly Backdrop[] {
  return useSyncExternalStore(subscribe, () => backdrops);
}
