// Messages for the Help window's navigation and search. The documentation
// pages supply their own content.

import { keysText } from "../../core/commands/commandTable";
import { HELP_KEYS } from "./helpModel";

export const LINK_FAILED = "Couldn't open the link.";
export const BACK = "Back";
export const FORWARD = "Forward";

/** Format the search's empty result with the query in curly quotes. */
export const noPageMatch = (query: string): string => `No page mentions “${query}”.`;

/** Format Back's tooltip with its shortcut in platform-specific notation. */
export const backHint = (): string => `${BACK} (${keysText(HELP_KEYS.back)})`;

/** Format Forward's tooltip with its shortcut in platform-specific notation. */
export const forwardHint = (): string => `${FORWARD} (${keysText(HELP_KEYS.forward)})`;

/** Format the accessible name of the link to the page before. */
export const previousPage = (label: string): string => `Previous page: ${label}`;

/** Format the accessible name of the link to the page after. */
export const nextPage = (label: string): string => `Next page: ${label}`;
