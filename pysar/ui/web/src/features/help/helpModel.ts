// Build the Help pages from the docs, resolve the links between them and
// search them. Drafts, templates and docs/README.md stay out. That README
// indexes the docs on GitHub, and the sidebar does its job here.

import { COMMANDS, combosFor, comboText, type Platform } from "../../core/commands/commandTable";
import { plainText } from "./markdownInlineModel";
import { type Block, blocksText, parseMarkdown } from "./markdownModel";

/** Page opened by Help > About Pysar. */
export const ABOUT = "about";

/**
 * Id of the Keyboard shortcuts page. The page shows the intro of its doc and
 * then this platform's keys from the command table.
 */
export const SHORTCUTS = "reference/keyboard-shortcuts";

/** One page of the help window: a doc from docs/ or About. */
export interface HelpPage {
  /**
   * The doc's path in docs/ without .md, and without /README for a folder's
   * index: "reference/sound-list" or "guides".
   */
  id: string;

  /** Path in docs/, like "reference/sound-list.md". Empty for About. */
  path: string;

  /** The page's first heading. */
  title: string;

  /** Page name in the sidebar. */
  label: string;
  group: GroupId;

  /** The Markdown without the first heading. The article's title shows it. */
  blocks: Block[];

  /** Searchable text from the page's title and body. */
  text: string;
}

export type GroupId = "start" | "guides" | "reference" | "troubleshooting" | "about";

/** The sidebar's groups in order. Groups without a title are single pages. */
export const GROUPS: readonly { id: GroupId; title: string | null }[] = [
  { id: "start", title: null },
  { id: "guides", title: "Guides" },
  { id: "reference", title: "Reference" },
  { id: "troubleshooting", title: null },
  { id: "about", title: null },
];

// The page ids in their order within each group. Pages not listed here come
// after the listed ones, sorted by their sidebar name.
const ORDER = [
  "getting-started",
  "guides/replace-a-song",
  "guides/replace-a-sound-effect",
  "guides/add-sounds",
  "guides/export-sounds",
  "guides/sound-files",
  "guides/copy-between-games",
  "guides/edit-sequences",
  "guides/edit-instruments",
  SHORTCUTS,
  "reference/consoles-and-files",
  "reference/sound-list",
  "reference/history-and-versions",
  "reference/settings-and-themes",
];

// Sidebar names by page id. They replace titles that are too long for the
// sidebar or the same as their group's title.
const LABELS: Record<string, string> = {
  "guides/sound-files": "Sound files",
  "reference/consoles-and-files": "Consoles and files",
  "reference/switch-and-switch-2": "Switch and Switch 2",
  "reference/switch-nintendoware": "Switch NintendoWare",
};

// Words that find About in the search. About has no doc to search.
const ABOUT_TEXT =
  "About Pysar version credits special thanks New Super Mario Lost Worlds NSMLW Discord community " +
  "view source what's new";

/**
 * Return a doc's page id: its path without .md and without a folder's README.
 * "guides/README.md" gives "guides", and docs/README.md gives "".
 */
export function pageId(path: string): string {
  return path.replace(/\.md$/i, "").replace(/(^|\/)README$/i, "");
}

/** Return whether a doc is a draft: its first paragraph starts with "Draft." */
export function isDraft(blocks: readonly Block[]): boolean {
  const first = blocks.find(block => block.type !== "heading");
  return first?.type === "paragraph" && plainText(first.children).trimStart().startsWith("Draft.");
}

function groupOf(id: string): GroupId {
  const folder = id.split("/")[0];
  if (folder === "guides" || folder === "reference") {
    return folder;
  }

  return id === "troubleshooting" ? "troubleshooting" : "start";
}

/**
 * Build the written docs and About as pages, in sidebar order. Drafts and
 * docs/README.md are left out, and so are templates: the docs in a file or
 * folder whose name starts with "_".
 *
 * sources maps each doc's path in docs/ to its Markdown. A path looks like
 * "guides/add-sounds.md". The pages write shortcuts as platform writes them.
 */
export function helpPages(sources: Readonly<Record<string, string>>, platform: Platform = "windows"): HelpPage[] {
  const pages: HelpPage[] = [];
  for (const [path, source] of Object.entries(sources)) {
    const id = pageId(path);
    if (!id || path.split("/").some(part => part.startsWith("_"))) {
      continue;
    }

    const blocks = parseMarkdown(platformKeys(source, platform));
    if (isDraft(blocks)) {
      continue;
    }

    const first = blocks[0];
    const heading = first?.type === "heading" && first.level === 1 ? first : null;
    const title = heading ? plainText(heading.children) : id;
    const body = heading ? blocks.slice(1) : blocks;
    pages.push({
      id,
      path,
      title,
      label: LABELS[id] ?? title,
      group: groupOf(id),
      blocks: body,
      text: `${title}\n${blocksText(body)}`,
    });
  }

  pages.push({
    id: ABOUT,
    path: "",
    title: "About Pysar",
    label: "About Pysar",
    group: "about",
    blocks: [],
    text: ABOUT_TEXT,
  });

  const groupAt = (page: HelpPage): number => GROUPS.findIndex(group => group.id === page.group);
  const orderAt = (page: HelpPage): number => {
    const at = ORDER.indexOf(page.id);
    return at === -1 ? ORDER.length : at;
  };

  return pages.sort((a, b) => groupAt(a) - groupAt(b) || orderAt(a) - orderAt(b) || a.label.localeCompare(b.label));
}

/** A resolved destination inside Help or in the browser. */
export type LinkTarget =
  | {
      kind: "page";
      id: string;
      anchor: string | null;
    }
  | { kind: "anchor"; anchor: string }
  | { kind: "web"; url: string }

  /**
   * A link to a draft, a file outside the docs or an address Pysar doesn't
   * open. The link shows as text.
   */
  | { kind: "none" };

/**
 * Resolve a relative href in the doc at from to a path in docs/. Return null
 * when the href leads out of docs/.
 *
 * from is a path in docs/. From "games/mario-kart-wii.md", the href
 * "../images/kart.png" gives "images/kart.png".
 */
export function resolvePath(from: string, href: string): string | null {
  const parts = from.split("/").slice(0, -1);
  for (const part of href.split("/")) {
    if (part === "..") {
      if (!parts.length) {
        return null;
      }

      parts.pop();
    } else if (part !== "." && part !== "") {
      parts.push(part);
    }
  }

  return parts.join("/");
}

/**
 * Resolve where a link in the doc at path leads.
 *
 * shown holds the ids of the pages that the help window shows. A link to any
 * other doc leads nowhere, and so does a link to a file that isn't a doc.
 */
export function linkTarget(path: string, href: string, shown: ReadonlySet<string>): LinkTarget {
  if (/^https?:\/\//i.test(href)) {
    return { kind: "web", url: href };
  }

  if (href === "#") {
    return { kind: "none" };
  }

  if (href.startsWith("#")) {
    return { kind: "anchor", anchor: decodeURIComponent(href.slice(1)) };
  }

  if (/^[a-z][a-z0-9+.-]*:/i.test(href)) {
    return { kind: "none" };
  }

  const hash = href.indexOf("#");
  const file = hash === -1 ? href : href.slice(0, hash);
  const anchor = hash === -1 ? null : decodeURIComponent(href.slice(hash + 1)) || null;
  if (!/\.md$/i.test(file)) {
    return { kind: "none" };
  }

  const resolved = resolvePath(path, decodeURIComponent(file));
  if (resolved === null) {
    return { kind: "none" };
  }

  const id = pageId(resolved);
  if (!shown.has(id)) {
    return { kind: "none" };
  }

  return { kind: "page", id, anchor };
}

/** Split a search query into its words in lowercase. */
export function queryWords(query: string): string[] {
  return query.trim().toLowerCase().split(/\s+/).filter(Boolean);
}

/**
 * Find the pages whose title or text holds every word of query, ignoring
 * case. Pages whose title holds all of them come first. A query without
 * words finds every page.
 */
export function searchPages(pages: readonly HelpPage[], query: string): HelpPage[] {
  const words = queryWords(query);
  if (!words.length) {
    return [...pages];
  }

  const inTitle = (page: HelpPage): boolean => {
    const title = `${page.title} ${page.label}`.toLowerCase();
    return words.every(word => title.includes(word));
  };

  const found = pages.filter(page => {
    const text = `${page.label}\n${page.text}`.toLowerCase();
    return words.every(word => text.includes(word));
  });

  return [...found.filter(inTitle), ...found.filter(page => !inTitle(page))];
}

/** A run of text that the search marks as a match, or leaves plain. */
export interface TextRun {
  text: string;
  marked: boolean;
}

const escapePattern = (word: string): string => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Split text into runs that mark where the words of query occur, ignoring
 * case. The runs cover the whole text in order.
 *
 * markedRuns("The sound list", "LIST") gives "The sound " as a plain run and
 * "list" as a marked one.
 */
export function markedRuns(text: string, query: string): TextRun[] {
  // The longest word goes first so that a word inside another one doesn't
  // cut the longer match short.
  const words = queryWords(query).sort((a, b) => b.length - a.length);
  const pattern = words.length ? new RegExp(words.map(escapePattern).join("|"), "gi") : null;
  const matches = pattern ? text.matchAll(pattern) : [];

  const runs: TextRun[] = [];
  let at = 0;
  for (const match of matches) {
    if (match.index > at) {
      runs.push({ text: text.slice(at, match.index), marked: false });
    }

    runs.push({ text: match[0], marked: true });
    at = match.index + match[0].length;
  }

  if (at < text.length) {
    runs.push({ text: text.slice(at), marked: false });
  }

  return runs;
}

/** The documentation pages before and after a page, in sidebar order. */
export interface AdjacentPages {
  previous: HelpPage | null;
  next: HelpPage | null;
}

/**
 * Return the documentation pages before and after the page with the given
 * id. About isn't a documentation page, so both are null for About and for
 * an id that isn't a page.
 */
export function adjacentPages(pages: readonly HelpPage[], id: string): AdjacentPages {
  const docs = pages.filter(page => page.id !== ABOUT);
  const at = docs.findIndex(page => page.id === id);
  if (at === -1) {
    return { previous: null, next: null };
  }

  return { previous: docs[at - 1] ?? null, next: docs[at + 1] ?? null };
}

/**
 * Find a page by ID, or show WIP if the requested page is missing.
 *
 * With no ID, open the first page. A missing page also opens the first page
 * when WIP is unavailable. pages must not be empty.
 */
export function pageFor(pages: readonly HelpPage[], id: string | null | undefined): HelpPage {
  if (!id) {
    return pages[0]!;
  }

  const found = pages.find(page => page.id === id);
  if (found) {
    return found;
  }

  return pages.find(page => page.id === "wip") ?? pages[0]!;
}

/** Help page navigation history for Back and Forward. */
export interface Visits {
  /** Visited page IDs, oldest first. */
  stack: readonly string[];

  /** Index in stack of the current page. */
  at: number;
}

/** Show the page with id after the current one and drop the pages ahead. */
export function visit(visits: Visits, id: string): Visits {
  if (visits.stack[visits.at] === id) {
    return visits;
  }

  const stack = [...visits.stack.slice(0, visits.at + 1), id];
  return { stack, at: stack.length - 1 };
}

/** Go back or forward by one page. At either end, return visits unchanged. */
export function step(visits: Visits, by: -1 | 1): Visits {
  const at = visits.at + by;
  if (at < 0 || at >= visits.stack.length) {
    return visits;
  }

  return { stack: visits.stack, at };
}

/**
 * The help window's own shortcuts, written as combos like the command table's.
 * The window handles them, and its search field and tooltips show them.
 */
export const HELP_KEYS = {
  find: "Mod+F",
  back: "Alt+←",
  forward: "Alt+→",
} as const;

const KEY_FIELDS = ["keys", "windowKeys", "localKeys"] as const;

/** Match shortcuts written as modifiers followed by a key, like Ctrl+O. */
export const DOC_KEYS = new RegExp(
  "\\b(?:(?:Ctrl|Alt|Shift)\\+)+(?:F\\d{1,2}\\b|Enter|Space|Tab|Del" +
    "|Esc|Page Up|Page Down|Home|End|\\d…\\d|[A-Z0-9]\\b|[,./[\\]←→↑↓])",
  "g",
);

/**
 * Map each combo of the command table from its text on Windows to its text on
 * platform. On macOS "Ctrl+Shift+O" uses the Shift and Cmd symbols before O.
 */
export function tableKeys(platform: Platform): Map<string, string> {
  const names = new Map<string, string>();
  for (const spec of COMMANDS) {
    for (const field of KEY_FIELDS) {
      const theirs = combosFor(spec[field], platform);
      const windows = combosFor(spec[field], "windows");
      for (const [at, combo] of windows.entries()) {
        const text = comboText(combo, false);
        const other = theirs[at];
        if (!names.has(text) && other !== undefined) {
          names.set(text, comboText(other, platform === "mac"));
        }
      }
    }
  }

  return names;
}

/**
 * Rewrite the shortcuts in a doc's source for the given platform.
 *
 * The docs write shortcuts as Windows does, like "Ctrl+Shift+O". On another
 * platform each one reads as the command table writes it there. On macOS,
 * that example uses the Shift and Cmd symbols before O.
 */
export function platformKeys(source: string, platform: Platform): string {
  if (platform === "windows") {
    return source;
  }

  const names = tableKeys(platform);
  return source.replace(
    DOC_KEYS,
    combo => names.get(combo) ?? comboText(combo.replace(/^Ctrl\+/, "Mod+"), platform === "mac"),
  );
}
