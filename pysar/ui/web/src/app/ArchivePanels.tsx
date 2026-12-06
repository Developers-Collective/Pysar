import { type ReactElement, Suspense } from "react";
import { RevealSoundContext } from "../core/workspace/revealSound";
import type { ArchiveTab } from "../core/workspace/tabState";
import { ViewActionsContext } from "../core/workspace/viewActions";
import { AltoMixView } from "../features/alto/AltoMixView";
import { AltoPacksView } from "../features/alto/AltoPacksView";
import { EventsView } from "../features/alto/EventsView";
import { BanksView } from "../features/banks/BanksView";
import { GroupsView } from "../features/groups/GroupsView";
import { HistoryView } from "../features/history/HistoryView";
import { SoundPlayerContext } from "../features/player/playerContext";
import { PlayersView } from "../features/players/PlayersView";
import { ProblemsView } from "../features/problems/ProblemsView";
import { FileView } from "../features/singleFiles/FileView";
import { SoundList } from "../features/soundList/SoundList";
import { WavesWorkspace } from "../features/waves/WavesWorkspace";
import { archivePanelId, archiveTabId } from "../shell/tabs/tabHandoff";
import { lazyView } from "../ui/lazyView";
import { ViewBoundary } from "../ui/ViewBoundary";
import styles from "./App.module.css";
import { type Archives, archiveContent, type SoundDrag, viewBoundaryName } from "./appModel";
import type { ArchiveResources } from "./useArchiveResources";
import type { Inspector } from "./useInspector";
import type { WorkspaceActions } from "./useWorkspaceActions";

/** Load the editor separately, with preload and retry for its chunk. */
export const sequenceEditor = lazyView(() =>
  import("../features/sequenceEditor/SequenceEditor").then(module => module.SequenceEditor),
);

// Render within Suspense while the editor's chunk loads.
const SequenceEditor = sequenceEditor.View;

/** Window-owned state and actions passed to whichever archive view mounts. */
export interface ArchivePanelsProps {
  archives: Archives;
  resources: ArchiveResources;
  actions: WorkspaceActions;
  inspector: Inspector;
  soundDrag: SoundDrag;
}

/** Keep tab panel targets present while mounting only the active content. */
export function ArchivePanels(props: ArchivePanelsProps): ReactElement {
  const { archives } = props;

  return (
    <>
      {archives.tabs.map(tab => (
        <div
          key={tab.id}
          id={archivePanelId(tab.id)}
          role="tabpanel"
          aria-labelledby={archiveTabId(tab.id)}
          hidden={tab.id !== archives.activeId}
          tabIndex={-1}
          className={styles.archivePanel}
        >
          {tab.id === archives.activeId && <ActiveArchiveView {...props} tab={tab} />}
        </div>
      ))}
    </>
  );
}

interface ActiveArchiveProps extends ArchivePanelsProps {
  tab: ArchiveTab;
}

function ActiveArchiveView({ tab, ...props }: ActiveArchiveProps): ReactElement | null {
  const { archives, resources, actions } = props;
  const { player, drafts } = resources;
  const content = archiveContent(tab);
  if (!content) {
    return null;
  }

  if (content.kind === "sequence") {
    const { sound } = content;

    return (
      <ViewBoundary name="sequence editor" resetKeys={[tab.id, sound.sound_id]} onReset={sequenceEditor.retry}>
        <Suspense fallback={<p className={styles.opening}>Loading…</p>}>
          <SequenceEditor
            key={`${tab.id}/${sound.sound_id}`}
            archive={tab}
            sound={sound}
            player={player}
            drafts={drafts}
            onBack={archives.showSounds}
            onOpen={archives.openSequence}
          />
        </Suspense>
      </ViewBoundary>
    );
  }

  if (content.kind === "file") {
    return (
      <ViewBoundary name="file" resetKeys={[tab.id]}>
        <FileView tab={tab} player={player} onOpenEditor={archives.openSequence} />
      </ViewBoundary>
    );
  }

  if (content.kind === "sounds") {
    return (
      <ViewBoundary name="sound list" resetKeys={[tab.id]}>
        <ArchiveSoundList {...props} tab={tab} />
      </ViewBoundary>
    );
  }

  // Non-list views use the same sidebar navigation and reveal actions.
  const { view } = content;

  return (
    <RevealSoundContext.Provider value={actions.showInList}>
      <SoundPlayerContext.Provider value={player}>
        <ViewActionsContext.Provider value={actions.viewActions}>
          <div className={styles.view} data-view={view}>
            <ViewBoundary name={viewBoundaryName(view)} resetKeys={[tab.id, view]}>
              <TabView tab={tab} view={view} />
            </ViewBoundary>
          </div>
        </ViewActionsContext.Provider>
      </SoundPlayerContext.Provider>
    </RevealSoundContext.Provider>
  );
}

function ArchiveSoundList(props: ActiveArchiveProps): ReactElement {
  const { tab, archives, resources, actions, inspector, soundDrag } = props;
  const reveal = actions.reveal?.id === tab.id ? actions.reveal : null;

  return (
    <SoundList
      archive={tab}
      query={tab.query}
      types={tab.types}
      onTypesChange={archives.setTypes}
      source={resources.sounds}
      player={resources.player}
      onSelectionChange={archives.inspect}
      onOpenDetails={inspector.showSound}
      detailsOpen={inspector.open && !inspector.showsArchive}
      onCloseDetails={() => inspector.setOpen(false)}
      onOpenEditor={archives.openSequence}
      onQueryChange={archives.setQuery}
      selectedSound={tab.inspected}
      reveal={reveal}
      onRevealed={actions.revealed}
      onDragPress={soundDrag.press}
    />
  );
}

function TabView({ tab, view }: { tab: ArchiveTab; view: ArchiveTab["view"] }): ReactElement | null {
  switch (view) {
    case "events":
      return <EventsView archive={tab} />;
    case "banks":
      return <BanksView archive={tab} />;
    case "waves":
      return <WavesWorkspace archive={tab} />;
    case "groups":
      return tab.family === "Alto" ? <AltoPacksView archive={tab} /> : <GroupsView archive={tab} />;
    case "players":
      return tab.family === "Alto" ? <AltoMixView archive={tab} /> : <PlayersView archive={tab} />;
    case "history":
      return <HistoryView archive={tab} />;
    case "problems":
      return <ProblemsView archive={tab} />;
    case "sounds":
      return null;
  }
}
