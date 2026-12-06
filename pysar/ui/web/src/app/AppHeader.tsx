import { type ReactElement, useMemo, useState, useSyncExternalStore } from "react";
import { ALL_KINDS } from "../core/search/searchTypes";
import { useSettings } from "../core/settings/settings";
import { JobsIndicator } from "../features/jobs/JobsIndicator";
import { PlayerBar } from "../features/player/PlayerBar";
import { NavigationControls } from "../shell/NavigationControls";
import { NAV_ID } from "../shell/nav/SidebarNav";
import { ToolbarOpening } from "../shell/status/OpeningActivity";
import { TitleBar } from "../shell/TitleBar";
import { ToolbarActions } from "../shell/ToolbarActions";
import { ArchiveTabs } from "../shell/tabs/ArchiveTabs";
import { TabSearch } from "../shell/tabs/TabSearch";
import { UpdateButton } from "../shell/UpdateButton";
import { SidebarToggle } from "../ui/sidebar/Sidebar";
import type { ToolbarPlaceRefs } from "../ui/toolbar/ToolbarPlace";
import styles from "./App.module.css";
import { type Archives, openSettings } from "./appModel";
import { type AppLayout, EDITOR_SIDEBAR } from "./useAppLayout";
import type { ArchiveResources } from "./useArchiveResources";
import type { Inspector } from "./useInspector";
import type { WorkspaceActions } from "./useWorkspaceActions";

interface HeaderProps {
  archives: Archives;
  resources: ArchiveResources;
  actions: WorkspaceActions;
  layout: AppLayout;
  inspector: Inspector;
  barShown: boolean;

  /** Portal destinations for an open sequence editor's controls. */
  toolbarPlaces: ToolbarPlaceRefs;
}

/** Show the window's top: the title bar, the tab strip and the toolbar. */
export function AppHeader(props: HeaderProps): ReactElement {
  const { archives, resources, actions } = props;

  // The title bar lists every tab when the strip cannot show them all.
  const [tabsOverflow, setTabsOverflow] = useState(false);

  const activeId = archives.active?.id;
  const summary = archives.active?.summary;
  const editRevision = archives.active?.editRevision ?? 0;
  const { sounds } = resources;
  const searchArchive = useMemo(() => {
    if (!activeId || !summary) {
      return null;
    }

    return { id: activeId, summary, editRevision, states: () => sounds.stateSummary(activeId) };
  }, [activeId, summary, editRevision, sounds]);

  const tabSearch = tabsOverflow ? (
    <TabSearch tabs={archives.tabs} strip={archives.strip} activeId={archives.activeId} onSelect={archives.select} />
  ) : null;

  // Empty space in the title bar, tabs and toolbar can drag the window.
  return (
    <div className={styles.top} data-titlebar>
      <TitleBar
        query={archives.active?.query ?? ""}
        types={archives.active?.types ?? ALL_KINDS}
        searchArchive={searchArchive}
        onSearchChange={actions.changeSearch}
        onOpenSettings={openSettings}
        searchDisabled={!archives.active}
        corner={tabSearch}
        end={<UpdateButton />}
      />
      <ArchiveTabs
        tabs={archives.strip}
        activeId={archives.activeId}
        opening={archives.opening}
        windowCount={archives.windowCount}
        actions={archives}
        onDetach={resources.detachTab}
        onOverflowChange={setTabsOverflow}
      />
      <AppToolbar {...props} />
    </div>
  );
}

function AppToolbar(props: HeaderProps): ReactElement {
  const { archives, layout, inspector, barShown, toolbarPlaces } = props;
  const { statusBar } = useSettings();
  const { sidebar, editing, sidebarToggle } = layout;

  // An open sequence editor puts its back button and crumbs where the history
  // buttons are, and its draft's state before Details.
  return (
    <div className={styles.toolbar} role="group" aria-label="Archive controls">
      <div className={styles.toolbarStart}>
        <SidebarToggle
          side="left"
          label={editing ? "Sequence" : "Navigation"}
          panelId={editing ? EDITOR_SIDEBAR : NAV_ID}
          open={sidebar.state.shown}
          onToggle={() => sidebar.setShown()}
          buttonRef={sidebarToggle}
        />
        {editing ? (
          <div ref={toolbarPlaces.start} className={styles.editorStart} />
        ) : (
          <NavigationControls navigation={archives.navigation} />
        )}
      </div>
      <ToolbarMiddle {...props} />
      <div className={styles.toolbarEnd}>
        {editing && <div ref={toolbarPlaces.end} className={styles.editorEnd} />}
        {!statusBar && <ToolbarOpening names={archives.openingNames} />}
        {!barShown && <JobsIndicator />}
        {archives.active && (
          <SidebarToggle
            side="right"
            label="Details"
            panelId="inspector-sidebar"
            open={inspector.open}
            onToggle={() => inspector.setOpen(open => !open)}
            buttonRef={inspector.toggle}
          />
        )}
      </div>
    </div>
  );
}

function ToolbarMiddle(props: HeaderProps): ReactElement {
  const { archives, resources, actions, layout, toolbarPlaces } = props;
  const playing = usePlayerActive(resources.player);

  if (layout.banks || layout.waves) {
    return (
      <div className={styles.viewMiddle}>
        <div ref={toolbarPlaces.player} className={styles.viewPlayer} data-short={layout.banks || undefined} />
        <div ref={toolbarPlaces.actions} className={styles.viewActions} />
      </div>
    );
  }

  const quiet = layout.groups || layout.players;
  if (quiet && !playing) {
    return <div ref={toolbarPlaces.actions} className={styles.toolbarMiddle} />;
  }

  if (layout.editing || quiet) {
    return (
      <PlayerBar
        player={resources.player}
        onReveal={actions.showInList}
        canReveal={id => archives.tabs.some(tab => tab.id === id)}
        archives={archives.tabs}
        activeId={archives.activeId}
        display={layout.editing ? toolbarPlaces.display : undefined}
      />
    );
  }

  return (
    <div className={styles.toolbarMiddle}>
      <ToolbarActions />
    </div>
  );
}

// Whether the sound player plays or loads a sound. The snapshot is a boolean,
// so the toolbar renders again only when that changes and not on every
// update of the playback position.
function usePlayerActive(player: ArchiveResources["player"]): boolean {
  return useSyncExternalStore(player.subscribe, () => {
    const { status } = player.getSnapshot();

    return status === "playing" || status === "loading";
  });
}
