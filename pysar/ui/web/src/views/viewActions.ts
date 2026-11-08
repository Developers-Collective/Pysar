import { createContext, useContext } from "react";
import type { EventFocus } from "./altoStructureModel";

/** Window-level actions for the main-area views. App provides them. */
export interface ViewActions {
  /** Switches the archive's tab to Sounds, searched for chips like "player:PLAYER_BGM"
      (sounds/soundSearch.ts) */
  showSounds(archiveId: string, query: string): void;
  /** Switches the archive's tab to Events showing an Alto event (altoStructureModel.ts focusEvent) */
  showEvent(archiveId: string, focus: EventFocus): void;
}

export const ViewActionsContext = createContext<ViewActions>({ showSounds: () => {}, showEvent: () => {} });

export function useViewActions(): ViewActions {
  return useContext(ViewActionsContext);
}
