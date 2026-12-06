// Messages for window-level controls, recovery notices and the tab strip.
// Feature-specific wording stays with the feature.

import { plural } from "../core/wording/words";

export const OPEN_HELP_FAILED = "Couldn't open the help";
export const RECOVER_FAILED = "Couldn't recover the changes";
export const DISCARD_RECOVERY_FAILED = "Couldn't discard the changes";
export const SKIP_UPDATE_FAILED = "Couldn't skip this version";
export const OPEN_RELEASE_FAILED = "Couldn't open the release page";
export const OPEN_LINK_FAILED = "Couldn't open the link";
export const VERSION_CONTROL_UNAVAILABLE = "Available soon";
export const OPEN_FILES_FAILED = "Couldn't open the files";
export const PREVIEW_TITLE = "PREVIEW FEATURE";

/** Title the recovery notice, like "Unsaved changes to revo_kart.brsar". */
export const recoveryTitle = (name: string): string => `Unsaved changes to ${name}`;
export const updateTitle = (version: string): string => `Pysar ${version} is available`;
export const currentVersion = (version: string): string => `Current version: ${version}`;

/** Head a release's notes, like "2.0.0 (2026-12-01)". */
export const releaseTitle = (version: string, date: string | null): string => (date ? `${version} (${date})` : version);

/** Count the archives in the tab list, like "2 archives". */
export const archiveCount = (count: number): string => plural(count, "archive");

/** Warn about unfinished support: "Switch support is still in development." */
export const previewNotice = (platform: string): string => `${platform} support is still in development.`;
