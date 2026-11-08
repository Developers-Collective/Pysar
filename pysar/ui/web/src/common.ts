// Small shared helpers. Keep this free of React, CSS and anything else Node can't load,
// because the .test.mjs files import it.

/** The message of a thrown value. It isn't always an Error. */
export const errorMessage = (reason: unknown): string => reason instanceof Error ? reason.message : String(reason);

/** "1 note", "2 notes" */
export const plural = (count: number, thing: string): string => `${count.toLocaleString("en-US")} ${thing}${count === 1 ? "" : "s"}`;

export const clamp = (value: number, low: number, high: number): number => Math.min(high, Math.max(low, value));

/** Always false under Node's tests. They have no window. */
export const isMac = (): boolean => typeof window !== "undefined" && window.desktop?.platform === "darwin";

/** "Reveal in Finder", or the other systems' equivalent */
export const revealLabel = (): string => isMac() ? "Reveal in Finder"
  : typeof window !== "undefined" && window.desktop?.platform === "win32" ? "Show in Explorer" : "Open containing folder";

/** shortcut("S") is "⌘S" on macOS and "Ctrl+S" elsewhere */
export const shortcut = (key: string): string => isMac() ? `⌘${key}` : `Ctrl+${key}`;
