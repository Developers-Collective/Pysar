// Edit menu Copy and Paste for a view with a clipboard of its own, like the
// Banks view's programs. The view claims Copy and Paste while it shows.
// Otherwise Copy and Paste act on sounds.

/** Copy and paste handlers claimed by the active view, such as Banks. */
export interface ViewClipboard {
  copy(): void;
  paste(): void;
}

let claimed: ViewClipboard | null = null;

/**
 * Route Edit menu Copy and Paste to this view. Call the returned function to
 * release the claim when the view stops handling clipboard commands.
 */
export function claimClipboard(view: ViewClipboard): () => void {
  claimed = view;
  return () => {
    if (claimed === view) {
      claimed = null;
    }
  };
}

/** Return the view handling Copy and Paste, or null if unclaimed. */
export const viewClipboard = (): ViewClipboard | null => claimed;
