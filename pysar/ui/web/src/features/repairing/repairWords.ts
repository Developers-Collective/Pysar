// Wording for the Repair sheet and the sound list's problem notice.

import { count } from "../../core/wording/words";

export const CHECK_FAILED = "Couldn't check the archive";
export const REPAIR_FAILED = "Couldn't repair the archive";
export const READ_ONLY = "This archive is read-only. Its problems can't be repaired here.";
export const NO_PROBLEMS = "No problems found";

/** Format a cluster's disclosure label, like "Show 12". */
export const showCount = (findings: number): string => `Show ${count(findings)}`;
export const showAll = (findings: number): string => `Show all ${count(findings)}`;

/** Add the Review action to a problem notice's accessible label. */
export const reviewLabel = (notice: string): string => `${notice}. Review…`;
