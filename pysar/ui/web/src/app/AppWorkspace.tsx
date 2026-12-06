import type { ReactElement } from "react";
import { ArchiveErrors } from "../features/archiveErrors/ArchiveErrors";
import { MissingFileNotice } from "../features/missingFiles/MissingFileNotice";
import { CopyToast } from "../features/pasting/CopyToast";
import { PlayerBar } from "../features/player/PlayerBar";
import { EndedRunNotice } from "../features/reporting/EndedRunNotice";
import { DropToOpen } from "../features/start/DropToOpen";
import { StartPage } from "../features/start/StartPage";
import { SidebarNav } from "../shell/nav/SidebarNav";
import { PreviewNotice } from "../shell/PreviewNotice";
import { RecoveryNotice } from "../shell/RecoveryNotice";
import { archivePanelId } from "../shell/tabs/tabHandoff";
import { ArchiveGroupContext } from "../ui/ArchiveSwitcher";
import { Toasts } from "../ui/notify/Toasts";
import { Sidebar, SidebarPlaces } from "../ui/sidebar/Sidebar";
import { ViewBoundary } from "../ui/ViewBoundary";
import styles from "./App.module.css";
import { AppInspector } from "./AppInspector";
import { CreationSheets } from "./AppOverlays";
import { ArchivePanels, type ArchivePanelsProps } from "./ArchivePanels";
import { type AppLayout, EDITOR_SIDEBAR } from "./useAppLayout";

interface WorkspaceProps extends ArchivePanelsProps {
  layout: AppLayout;
}

/** Contain view failures so the title bar and toolbar remain usable. */
export function AppWorkspace(props: WorkspaceProps): ReactElement {
  const { archives, resources, actions, layout, inspector } = props;
  const { sidebar, widths, navShown, editorSidebarOpen } = layout;
  const panelId = archives.activeId ? archivePanelId(archives.activeId) : undefined;

  return (
    <ViewBoundary name="window's views" resetKeys={[archives.activeId]}>
      <div className={styles.chrome} data-settling={!layout.settled}>
        <SidebarNav
          archive={archives.active ?? null}
          shown={navShown}
          width={sidebar.state.width}
          windowWidth={layout.windowWidth}
          controls={panelId}
          onSelect={inspector.selectNav}
          infoShown={inspector.showsArchive}
          onWidth={sidebar.setWidth}
          onResizeActiveChange={layout.setResizing}
          navRef={layout.navRef}
        />
        <div
          ref={widths.container}
          className={styles.panels}
          data-nav={navShown}
          data-left-open={editorSidebarOpen}
          data-inspector-open={inspector.open}
          data-resizing={layout.resizing}
          style={layout.panelStyle}
        >
          <EditorSidebar layout={layout} />
          <SidebarPlaces left={layout.navigatorAccess} right={inspector.access}>
            <WorkspaceContent {...props} />
          </SidebarPlaces>
          <AppInspector
            archives={archives}
            player={resources.player}
            inspector={inspector}
            layout={layout}
            showInList={actions.showInList}
          />
        </div>
      </div>
    </ViewBoundary>
  );
}

// The editor supplies its navigator through a portal once its chunk loads.
function EditorSidebar({ layout }: { layout: AppLayout }): ReactElement {
  const { widths } = layout;

  return (
    <Sidebar
      id={EDITOR_SIDEBAR}
      side="left"
      title="Sequence"
      open={layout.editorSidebarOpen}
      onClose={layout.closeEditorSidebar}
      width={widths.widths.left}
      min={widths.min.left}
      max={widths.max.left}
      onResize={width => widths.resize("left", width)}
      onReset={() => widths.reset("left")}
      onResizeActiveChange={layout.setResizing}
      place={layout.navigator}
    >
      <p>Loading…</p>
    </Sidebar>
  );
}

function WorkspaceContent(props: WorkspaceProps): ReactElement {
  const { archives, resources, actions, layout } = props;

  // The sequence editor and the Banks and Waves views keep their players in
  // the toolbar. The Groups and Players views play nothing, so their toolbar
  // shows the sound player only while a sound plays.
  const inToolbar = Boolean(layout.editing) || layout.banks || layout.waves || layout.groups || layout.players;
  const playerFloats = Boolean(archives.active) && !inToolbar;

  return (
    <main className={styles.workspace} aria-label="Workspace" data-player={playerFloats || undefined}>
      <ArchiveGroupContext.Provider value={resources.group}>
        <ArchiveErrors />
        <EndedRunNotice />
        <RecoveryNotice />
        <MissingFileNotice player={resources.player} />
        <CopyToast />
        <Toasts />
        <CreationSheets player={resources.player} showInList={actions.showInList} />
        {archives.tabs.length === 0 && <StartPage />}
        <DropToOpen />
        <PreviewNotice platform={archives.active?.platform} />
        <ArchivePanels {...props} />
        {playerFloats && (
          <div className={styles.playerCapsule}>
            <PlayerBar
              player={resources.player}
              onReveal={actions.showInList}
              canReveal={id => archives.tabs.some(tab => tab.id === id)}
              archives={archives.tabs}
              activeId={archives.activeId}
              floating
            />
          </div>
        )}
      </ArchiveGroupContext.Provider>
    </main>
  );
}
