import table from "../../../shared/commands.json" with { type: "json" };
import { detectPlatform } from "../common";

export type Platform = "mac" | "windows" | "linux";

/** A command and the platform rules for its labels and shortcuts. */
export interface CommandSpec {
  id: string;
  title: string;

  /** The title on macOS, like "Quit Pysar". */
  macTitle?: string;

  /** Titles for other menu states, like "Hide sidebar". */
  variants?: string[];

  /**
   * Whether the menu adds what the command acts on to the title, like "Undo
   * Rename SE_JUMP".
   */
  named?: boolean;

  /**
   * Description for the Keyboard shortcuts sheet when the title alone does
   * not explain the action.
   */
  does?: string;
  group: string;
  menu?: string;

  /**
   * The menu on macOS when it differs from menu. Settings goes in the app
   * menu there, for example.
   */
  macMenu?: string;

  /** Shortcuts handled by the native menu. */
  keys?: string[];

  /** Shortcuts handled at the window level. */
  windowKeys?: string[];

  /** Shortcuts handled within a part of the page, like the sound list. */
  localKeys?: string[];

  /** "host" routes the command to Python. */
  runs?: "host";

  /** False excludes the command from command mode. */
  palette?: boolean;

  /** False excludes the command from the Keyboard shortcuts sheet. */
  sheet?: boolean;

  /** Whether Ctrl or Cmd window shortcuts work in text fields, like Cmd+K. */
  inFields?: boolean;
  platforms?: Platform[];

  /** Available only while Pysar runs with --debug. */
  debug?: boolean;

  /** Alternative search terms for command mode. */
  aliases?: string[];
}

/** Menu order and commands shared with the host. */
export interface CommandTable {
  menus: string[];
  appMenu: string;
  groups: string[];
  soundMenu: { one: string[]; several: string[] };
  commands: CommandSpec[];
}

// JSON imports widen platform names to string. CommandSpec describes the
// schema shared with the host's command loader.
export const TABLE = table as CommandTable;
export const COMMANDS: readonly CommandSpec[] = TABLE.commands;
const BY_ID = new Map(COMMANDS.map(spec => [spec.id, spec]));

/** Find a command by ID. An unknown ID throws because it is a code error. */
export function commandSpec(id: string): CommandSpec {
  const spec = BY_ID.get(id);
  if (!spec) {
    throw new Error(`no command ${JSON.stringify(id)} in shared/commands.json`);
  }

  return spec;
}

/** Map a host platform name like "darwin" or "win32" to a Platform. */
export function platformOf(name: string): Platform {
  if (name === "darwin") {
    return "mac";
  }

  if (name === "win32") {
    return "windows";
  }

  return "linux";
}

/**
 * Return whether a command exists on platform. Debug commands count only when
 * debug is true.
 */
export function onPlatform(spec: CommandSpec, platform: Platform, debug = false): boolean {
  return (!spec.platforms || spec.platforms.includes(platform)) && (debug || !spec.debug);
}

// A combo for some platforms only, like "mac:Mod+Y". "other" means every
// platform but macOS.
const SCOPED = /^(mac|windows|linux|other):(.+)$/;

/**
 * Return the combos in list that apply on platform, like "Mod+Z". A scoped
 * combo counts only on its platforms and loses its prefix.
 */
export function combosFor(list: readonly string[] | undefined, platform: Platform): string[] {
  const combos: string[] = [];
  for (const entry of list ?? []) {
    const scoped = SCOPED.exec(entry);
    if (!scoped) {
      combos.push(entry);
      continue;
    }

    const where = scoped[1];
    if (where === platform || (where === "other" && platform !== "mac")) {
      combos.push(scoped[2]!);
    }
  }

  return combos;
}

/** Return every combo of a command on platform, menu keys first. */
export function allCombos(spec: CommandSpec, platform: Platform): string[] {
  return [
    ...combosFor(spec.keys, platform),
    ...combosFor(spec.windowKeys, platform),
    ...combosFor(spec.localKeys, platform),
  ];
}

const MAC_ORDER = ["Ctrl", "Alt", "Shift", "Mod"];
const OTHER_ORDER = ["Mod", "Ctrl", "Alt", "Shift"];

/**
 * Split a combo into its keys, like ["Mod", "Shift", "P"]. The modifiers come
 * first, in the platform's order: Ctrl Option Shift Cmd on macOS and Ctrl Alt
 * Shift elsewhere.
 */
export function comboKeys(combo: string, mac: boolean): string[] {
  const keys = combo.split("+");
  const key = keys.pop()!;
  const order = mac ? MAC_ORDER : OTHER_ORDER;

  return [...keys.sort((a, b) => order.indexOf(a) - order.indexOf(b)), key];
}

const MAC_KEYS: Record<string, string> = { Mod: "⌘", Alt: "⌥", Shift: "⇧", Ctrl: "⌃", Enter: "↩", Del: "⌫" };

/** Format a key using macOS symbols or names such as Ctrl and Shift. */
export function keyLabel(key: string, mac: boolean): string {
  if (mac) {
    return MAC_KEYS[key] ?? key;
  }

  return key === "Mod" ? "Ctrl" : key;
}

/** Format a combo with macOS symbols or names, like "Ctrl+Shift+P". */
export function comboText(combo: string, mac: boolean): string {
  return comboKeys(combo, mac)
    .map(key => keyLabel(key, mac))
    .join(mac ? "" : "+");
}

/**
 * Return the shortcut that a menu shows for a command, like "Ctrl+Z" on
 * Windows, or undefined when the command has no keys on platform.
 */
export function shortcutText(spec: CommandSpec, platform: Platform): string | undefined {
  const first = allCombos(spec, platform)[0];
  return first === undefined ? undefined : comboText(first, platform === "mac");
}

/** Return the active OS platform ("windows" in Node tests without a window). */
export function currentPlatform(): Platform {
  return platformOf(detectPlatform());
}

/**
 * Return a command's shortcut as menus write it, like "Ctrl+Z" on Windows,
 * or "" for a command without one.
 */
export const keysOf = (id: string, platform: Platform = currentPlatform()): string =>
  shortcutText(commandSpec(id), platform) ?? "";

/**
 * Append a command's shortcut to a tooltip's label, like "Find (Ctrl+F)" on
 * Windows. A command without keys leaves the label as it is.
 */
export function withKeys(label: string, id: string, platform: Platform = currentPlatform()): string {
  const keys = keysOf(id, platform);
  return keys ? `${label} (${keys})` : label;
}

/**
 * Format a combo that isn't in the command table for the platform. "Mod+A"
 * uses the Cmd symbol on macOS and becomes "Ctrl+A" elsewhere.
 */
export const keysText = (combo: string, platform: Platform = currentPlatform()): string =>
  comboText(combo, platform === "mac");

/**
 * Return a modifier key's name for phrases like "Ctrl-scroll" on Windows.
 * macOS shows modifier symbols and other platforms show Ctrl Alt Shift.
 */
export const modifierText = (key: "Mod" | "Alt" | "Shift" | "Ctrl", platform: Platform = currentPlatform()): string =>
  keyLabel(key, platform === "mac");

// KeyboardEvent.key values differ from some names in the command table.
const EVENT_KEYS: Record<string, readonly string[]> = {
  "↑": ["ArrowUp"],
  "↓": ["ArrowDown"],
  "←": ["ArrowLeft"],
  "→": ["ArrowRight"],
  Del: ["Delete"],
  Esc: ["Escape"],
  Space: [" "],
  "Page Up": ["PageUp"],
  "Page Down": ["PageDown"],
};

/** Key and modifiers used to match a keyboard event to a command. */
export interface KeyPress {
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
}

/**
 * Return whether a key press matches a combo. The digit range written with
 * an ellipsis between 1 and 9 matches any digit from 1 through 9.
 *
 * Shift doesn't count for symbols like "?". Some keyboard layouts need Shift
 * for a symbol and others don't.
 */
export function matchesCombo(press: KeyPress, combo: string, mac: boolean): boolean {
  const parts = combo.split("+");
  const key = parts.pop()!;
  const has = (modifier: string) => parts.includes(modifier);

  // Off macOS, Mod and Ctrl are the same key. The Windows key is in no combo.
  const macControls = press.metaKey === has("Mod") && press.ctrlKey === has("Ctrl");
  const otherControls = !press.metaKey && press.ctrlKey === (has("Mod") || has("Ctrl"));
  const controlsMatch = mac ? macControls : otherControls;
  if (!controlsMatch || press.altKey !== has("Alt")) {
    return false;
  }

  const symbol = key.length === 1 && !/[a-z0-9]/i.test(key);
  if (!symbol && press.shiftKey !== has("Shift")) {
    return false;
  }

  if (key === "1…9") {
    return /^[1-9]$/.test(press.key);
  }

  // macOS reports its Delete key as Backspace.
  if (key === "Del" && mac && press.key === "Backspace") {
    return true;
  }

  const names = EVENT_KEYS[key] ?? [key];

  return names.some(name => (name.length === 1 ? name.toLowerCase() === press.key.toLowerCase() : name === press.key));
}

/** Find the first command matching a key press, or return null. */
export function commandForKey(
  press: KeyPress,
  kind: "windowKeys" | "localKeys" | "keys",
  platform: Platform,
  specs: readonly CommandSpec[] = COMMANDS,
): CommandSpec | null {
  const mac = platform === "mac";

  return (
    specs.find(spec => {
      if (!onPlatform(spec, platform)) {
        return false;
      }

      return combosFor(spec[kind], platform).some(combo => matchesCombo(press, combo, mac));
    }) ?? null
  );
}

/**
 * List the menus containing a command, like ["Edit menu", "right-click menu"].
 * Command mode shows these locations next to the command.
 */
export function placesOf(spec: CommandSpec, platform: Platform): string[] {
  const menu = platform === "mac" ? (spec.macMenu ?? spec.menu) : spec.menu;
  const places = menu ? [`${menu} menu`] : [];
  if (TABLE.soundMenu.one.includes(spec.id) || TABLE.soundMenu.several.includes(spec.id)) {
    places.push("right-click menu");
  }

  return places;
}

/** Return the platform's default command title before state changes it. */
export function titleOf(spec: CommandSpec, platform: Platform): string {
  return platform === "mac" ? (spec.macTitle ?? spec.title) : spec.title;
}

/**
 * Return every title the table allows for a command: its title, its macOS
 * title and its variants. Command mode finds a command by any of them. A test
 * checks the titles that the menus build against this list.
 */
export function titlesOf(spec: CommandSpec): string[] {
  const titles = [spec.title];
  if (spec.macTitle) {
    titles.push(spec.macTitle);
  }

  titles.push(...(spec.variants ?? []));

  return titles;
}

/** Command mode's note when no command matches the search. */
export const NO_COMMAND = "No command by that name. Try another word.";

/**
 * Return the shortcuts that the menus show on Windows and Linux but the page
 * handles, including Alt or Ctrl with the Left arrow key.
 *
 * They're spelled as gui_lib spells them. The menu leaves these keys to the
 * page's window and local handlers. On macOS the set is empty.
 */
export function shownOnlyShortcuts(platform: Platform, specs: readonly CommandSpec[] = COMMANDS): Set<string> {
  const shown = new Set<string>();
  if (platform === "mac") {
    return shown;
  }

  for (const spec of specs) {
    const inMenu = spec.menu && onPlatform(spec, platform, true);
    if (!inMenu || combosFor(spec.keys, platform).length > 0) {
      continue;
    }

    const combo = combosFor(spec.windowKeys, platform)[0] ?? combosFor(spec.localKeys, platform)[0];
    if (combo === undefined) {
      continue;
    }

    // gui_lib writes Mod as Ctrl and keeps the combo's own key order.
    const keys = combo.split("+").map(key => (key === "Mod" ? "Ctrl" : key));
    shown.add(keys.join("+"));
  }

  return shown;
}

/** One command shown in Keyboard shortcuts with its alternative keys. */
export interface SheetShortcut {
  id: string;

  /**
   * Each alternative is a list of keys pressed together, with modifiers first.
   */
  keys: string[][];
  does: string;
}

/** A named section of the Keyboard shortcuts sheet. */
export interface SheetGroup {
  title: string;
  shortcuts: SheetShortcut[];
}

/**
 * Return the sections of the Keyboard shortcuts sheet: every command with keys
 * on platform, in the table's groups and order.
 */
export function shortcutGroups(
  platform: Platform,
  specs: readonly CommandSpec[] = COMMANDS,
  groups: readonly string[] = TABLE.groups,
): SheetGroup[] {
  const mac = platform === "mac";
  const sections: SheetGroup[] = [];

  for (const title of groups) {
    const shortcuts: SheetShortcut[] = [];
    for (const spec of specs) {
      if (spec.group !== title || spec.sheet === false || !onPlatform(spec, platform)) {
        continue;
      }

      const keys = allCombos(spec, platform).map(combo => comboKeys(combo, mac));
      const does = spec.does ?? titleOf(spec, platform).replace(/…$/, "");
      if (keys.length > 0) {
        shortcuts.push({ id: spec.id, keys, does });
      }
    }

    if (shortcuts.length > 0) {
      sections.push({ title, shortcuts });
    }
  }

  return sections;
}
