import { createContext, useContext } from "react";

/** Query and optional row ID ("s4") for focusing the Alto Events view. */
export interface EventFocus {
  id: string | null;
  query: string;
}

/** Navigation callbacks supplied to main-area views by App. */
export interface ViewActions {
  /** Switch the archive tab to Sounds and filter by query ("player:BGM"). */
  showSounds(archiveId: string, query: string): void;

  /** Switch the archive tab to Events and focus the requested Alto event. */
  showEvent(archiveId: string, focus: EventFocus): void;
}

export const ViewActionsContext = createContext<ViewActions>({
  showSounds: () => {},
  showEvent: () => {},
});

/** Read the archive navigation callbacks from ViewActionsContext. */
export function useViewActions(): ViewActions {
  return useContext(ViewActionsContext);
}
