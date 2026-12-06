// Host calls of the help window: the page that it opens at, and the pages
// that the host asks it to show while it's open.

import { host, on } from "../../core/hostBridge";

/**
 * Ask the host for the id of the page that it opened the window at. null
 * leaves the choice to the page.
 */
export const getHelpPage = (): Promise<string | null> => host<string | null>("getHelpPage");

/**
 * Listen for the ids of the pages that the host asks the open window to
 * show. Return a function that stops listening.
 */
export const onHelpPageRequested = (listener: (id: string) => void): (() => void) =>
  on<string>("desktop.helpPageRequested", listener);
