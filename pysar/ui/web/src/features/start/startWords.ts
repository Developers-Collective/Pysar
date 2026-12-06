// Wording for opening archives and browsing recent files on the start page.
// Includes the errors from opening files or links.

import { keysText } from "../../core/commands/commandTable";

export type LearnLink = { label: string; help: string } | { label: string; url: string };

// The Learn links of the start page. The Help menu and the About page show
// the same links. Documentation opens the help window on the pages of the
// repo's docs/ folder. What's new is on GitHub.
export const LEARN_LINKS: readonly LearnLink[] = [
  { label: "Documentation", help: "getting-started" },
  { label: "What's new", url: "https://github.com/Developers-Collective/Pysar/releases" },
];

export const NOTHING_OPENED = "Nothing opened yet.";
export const HOW_TO_OPEN = "Drop an archive on this window or use Open…";
export const RECOVERABLE = "Unsaved changes from the last run can be recovered";

/** Explain an empty recent archive search. */
export const noRecentMatch = (query: string): string => `No recent archive matches “${query}”.`;
export const removeRecentLabel = (name: string): string => `Remove ${name} from the list`;

/** Format the remove button's tooltip with its shortcut. */
export const removeRecentTitle = (): string => `Remove from the list (${keysText("Del")})`;

export const OPEN_DIALOG_FAILED = "Couldn't show the open dialog";
export const FOLDER_DIALOG_FAILED = "Couldn't show the folder dialog";
export const removeFailed = (name: string): string => `Couldn't remove ${name} from the list`;

/** Format the version beneath the app name, like "Version 2.1 beta 2". */
export const versionText = (label: string): string => `Version ${label}`;

/**
 * Format the error for a recent archive or link that didn't open, like
 * "Couldn't open revo_kart.brsar".
 */
export const openFailed = (name: string): string => `Couldn't open ${name}`;
