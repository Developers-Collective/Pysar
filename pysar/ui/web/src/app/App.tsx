import type { ReactElement } from "react";
import { changeSetting, useSettings } from "../core/settings/settings";
import { useArchiveTabs } from "../core/workspace/useArchiveTabs";
import { useExportDrops } from "../features/exporting/useExportDrops";
import { usePasteCommands } from "../features/pasting/usePasteCommands";
import { useSoundDrag } from "../features/pasting/useSoundDrag";
import { useSystemMedia } from "../features/player/useSystemMedia";
import { OpeningBar } from "../shell/status/OpeningActivity";
import { StatusBar } from "../shell/status/StatusBar";
import { useTabShortcuts } from "../shell/tabs/useTabShortcuts";
import { useDiscordActivity } from "../shell/useDiscordActivity";
import { useGlobalKeys } from "../shell/useGlobalKeys";
import { ToolbarPlaceProvider, useToolbarPlaces } from "../ui/toolbar/ToolbarPlace";
import { ViewBoundary } from "../ui/ViewBoundary";
import styles from "./App.module.css";
import { AppHeader } from "./AppHeader";
import { AppOverlays } from "./AppOverlays";
import { AppWorkspace } from "./AppWorkspace";
import { useAppLayout } from "./useAppLayout";
import { useArchiveResources } from "./useArchiveResources";
import { useInspector } from "./useInspector";
import { useWorkspaceActions } from "./useWorkspaceActions";

/** Own the archive window's shared state and connect its views to the host. */
export function App(): ReactElement {
  const archives = useArchiveTabs();
  useTabShortcuts(archives.strip, archives.activeId, archives.select);
  usePasteCommands(archives.tabs, archives.activeId);
  const soundDrag = useSoundDrag(archives.tabs, archives.activeId, archives.select);
  useExportDrops();

  const resources = useArchiveResources(archives);
  const actions = useWorkspaceActions(archives);
  const inspector = useInspector(archives);
  const layout = useAppLayout(archives, inspector.open);
  useDiscordActivity(archives.active);
  useSystemMedia(resources.player, archives.tabs);

  // While a sequence is open, its editor puts its bar into the toolbar.
  const toolbar = useToolbarPlaces();

  // Jobs and opening files live in the status bar when shown, otherwise in
  // the toolbar. A window without an archive gets a bar only while files open.
  const { statusBar } = useSettings();
  const barShown = statusBar && Boolean(archives.active);

  useGlobalKeys({
    tabs: archives.strip,
    select: archives.select,
    navigation: archives.navigation,
    player: resources.player,
    toggleDetails: () => inspector.setOpen(open => !open),
    archive: archives.active ?? null,
    setView: archives.setView,
    detailsOpen: inspector.open,
    openSequence: archives.openSequence,
    statusBar,
    toggleStatusBar: () => changeSetting("statusBar", !statusBar),
  });

  return (
    <div className={styles.shell}>
      <AppHeader
        archives={archives}
        resources={resources}
        actions={actions}
        layout={layout}
        inspector={inspector}
        barShown={barShown}
        toolbarPlaces={toolbar.refs}
      />
      <ToolbarPlaceProvider places={toolbar.places}>
        <AppWorkspace
          archives={archives}
          resources={resources}
          actions={actions}
          layout={layout}
          inspector={inspector}
          soundDrag={soundDrag}
        />
      </ToolbarPlaceProvider>
      {statusBar && !archives.active && <OpeningBar names={archives.openingNames} framed={layout.navShown} />}
      {barShown && archives.active && (
        <ViewBoundary name="status bar" resetKeys={[archives.activeId]}>
          <StatusBar
            archive={archives.active}
            player={resources.player}
            opening={archives.openingNames}
            framed={layout.navShown || layout.editorSidebarOpen || inspector.open}
            onOpenView={actions.openView}
          />
        </ViewBoundary>
      )}
      <AppOverlays
        archives={archives}
        player={resources.player}
        showInList={actions.showInList}
        soundDrag={soundDrag}
      />
    </div>
  );
}
