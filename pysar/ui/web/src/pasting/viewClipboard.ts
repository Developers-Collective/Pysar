// Edit menu Copy and Paste for a view with a clipboard of its own, like the Banks view's
// programs (usePasteCommands.ts). The view claims them while it shows. Sounds are copied and
// pasted otherwise.

export interface ViewClipboard { copy(): void; paste(): void }

let claimed: ViewClipboard | null = null;

/** Routes Edit menu Copy and Paste to view until the returned function is called */
export function claimClipboard(view: ViewClipboard): () => void {
  claimed = view;
  return () => { if (claimed === view) claimed = null; };
}

/** The view that claimed Copy and Paste, or null */
export const viewClipboard = (): ViewClipboard | null => claimed;
