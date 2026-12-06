import type { ReactElement } from "react";
import { RevealSoundContext } from "../core/workspace/revealSound";
import { NewSoundSheetHost } from "../features/creating/newSound";
import { ExportSheetHost } from "../features/exporting/ExportSheetHost";
import { NewFileSheetsHost } from "../features/newFiles/NewFileSheets";
import { SoundDragGhost, WorkspaceDropZone } from "../features/pasting/DragGhost";
import { IncomingDrag } from "../features/pasting/IncomingDrag";
import { PasteSheetHost } from "../features/pasting/PasteSheetHost";
import { PatchSheetHost } from "../features/patches/PatchSheetHost";
import { SoundPlayerContext } from "../features/player/playerContext";
import type { SoundPlayer } from "../features/player/SoundPlayer";
import { RepairSheetHost } from "../features/repairing/RepairSheetHost";
import { ReplaceSheetHost } from "../features/replacing/replace";
import { ReplaceWavesHost } from "../features/replacing/replaceWaves";
import { ReportSheetHost } from "../features/reporting/ReportSheet";
import { AddToArchiveHost } from "../features/singleFiles/addToArchive";
import { AppMenu } from "../shell/AppMenu";
import type { Archives, SoundDrag } from "./appModel";
import type { WorkspaceActions } from "./useWorkspaceActions";

interface SheetContextProps {
  player: SoundPlayer;
  showInList: WorkspaceActions["showInList"];
}

/**
 * Mount the sheets that create or replace sounds. Their sounds can play and
 * show in the sound list.
 */
export function CreationSheets({ player, showInList }: SheetContextProps): ReactElement {
  return (
    <RevealSoundContext.Provider value={showInList}>
      <SoundPlayerContext.Provider value={player}>
        <ReplaceSheetHost />
        <ReplaceWavesHost />
        <NewSoundSheetHost />
        <NewFileSheetsHost />
        <AddToArchiveHost />
      </SoundPlayerContext.Provider>
    </RevealSoundContext.Provider>
  );
}

interface OverlayProps extends SheetContextProps {
  archives: Archives;
  soundDrag: SoundDrag;
}

/** Keep window-wide commands and drops available outside the active view. */
export function AppOverlays({ archives, player, showInList, soundDrag }: OverlayProps): ReactElement {
  return (
    <>
      <AppMenu />
      <RevealSoundContext.Provider value={showInList}>
        <SoundPlayerContext.Provider value={player}>
          {/* Pasting from the Edit menu and dragging share the same sheet. */}
          <PasteSheetHost archives={archives.tabs} />
          <PatchSheetHost archives={archives.tabs} activeId={archives.activeId} />
          <ExportSheetHost archives={archives.tabs} activeId={archives.activeId} />
          <RepairSheetHost archives={archives.tabs} activeId={archives.activeId} />
        </SoundPlayerContext.Provider>
      </RevealSoundContext.Provider>
      <ReportSheetHost />
      {/* Sound drops can come from this window or another archive window. */}
      <WorkspaceDropZone />
      <SoundDragGhost drag={soundDrag} />
      <IncomingDrag tabs={archives.tabs} activeId={archives.activeId} onSelect={archives.select} />
    </>
  );
}
