import { EventsView } from "./views/EventsView";
import { Suspense } from "react";
import { SequenceInspector } from "./sequences/SequenceInspector";
import type { SequenceDrafts } from "./sequences/SequenceEditor";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { flushSync } from "react-dom";
import type { SoundRow, TabDrop } from "../shared/archives";
import { TitleBar } from "./shell/TitleBar";
import { Sidebar, SidebarPlaces, SidebarToggle, useSidebarPlace } from "./shell/Sidebar";
import { useSidebarWidths } from "./shell/useSidebarWidths";
import { ArchiveTabs, archivePanelId, archiveTabId } from "./shell/ArchiveTabs";
import { useArchiveTabs, type ArchiveTab } from "./shell/useArchiveTabs";
import { handOver, takeOver } from "./shell/tabHandoff";
import { NavigationControls } from "./shell/NavigationControls";
import { SafeModeButton } from "./shell/SafeModeButton";
import { ArchiveErrors, showError } from "./shell/ArchiveErrors";
import { forgetClosedArchives } from "./shell/archiveCaches";
import { useTabShortcuts } from "./shell/useTabShortcuts";
import { ArchiveGroupContext } from "./shell/ArchiveSwitcher";
import { useGroupMatches } from "./shell/useGroupMatches";
import { RestoreSession } from "./shell/RestoreSession";
import { RecoveryNotice } from "./shell/RecoveryNotice";
import { TabSearch } from "./shell/TabSearch";
import { UpdateButton } from "./shell/UpdateButton";
import { useDiscordActivity } from "./shell/useDiscordActivity";
import { AppMenu } from "./shell/AppMenu";
import { SoundList } from "./sounds/SoundList";
import { SoundDataSource } from "./sounds/SoundDataSource";
import { SoundPlayer } from "./sounds/SoundPlayer";
import { PlayerBar } from "./sounds/PlayerBar";
import { MissingStreamNotice } from "./sounds/MissingStreamNotice";
import { StreamInspector } from "./sounds/StreamInspector";
import { WaveInspector } from "./sounds/WaveInspector";
import { ArchiveInspector } from "./sounds/ArchiveInspector";
import { RevealSoundContext, type RevealRequest } from "./sounds/revealSound";
import { SoundPlayerContext } from "./sounds/playerContext";
import { InspectedSoundContext } from "./sounds/soundStates";
import { useGoneSounds } from "./sounds/useGoneSounds";
import { useSoundDrag } from "./pasting/useSoundDrag";
import { useExportDrops } from "./dragging/useExportDrops";
import { SoundDragGhost, WorkspaceDropZone } from "./pasting/DragGhost";
import { IncomingDrag } from "./pasting/IncomingDrag";
import { PasteSheetHost } from "./pasting/PasteSheetHost";
import { PatchSheetHost } from "./views/PatchSheetHost";
import { ExportSheetHost } from "./exporting/ExportSheetHost";
import { usePasteCommands } from "./pasting/usePasteCommands";
import { CopyToast } from "./pasting/CopyToast";
import { NAV_ID, SidebarNav, useWindowWidth } from "./sidebar/SidebarNav";
import { useSidebarLayout } from "./sidebar/useSidebarLayout";
import type { NavItem } from "./sidebar/sidebarState";
import { withChipsOf, type Search } from "./sounds/soundSearch";
import { BanksView } from "./views/BanksView";
import { GroupsView } from "./views/GroupsView";
import { AltoMixView } from "./views/AltoMixView";
import { AltoPacksView } from "./views/AltoPacksView";
import { focusEvent, type EventFocus } from "./views/altoStructureModel";
import { HistoryView } from "./views/HistoryView";
import { PlayersView } from "./views/PlayersView";
import { ProblemsView } from "./views/ProblemsView";
import { WavesView } from "./views/WavesView";
import { ViewActionsContext, type ViewActions } from "./views/viewActions";
import { lazyView } from "./shell/lazyView";
import { ViewBoundary } from "./shell/ViewBoundary";
import styles from "./App.module.css";

// The sequence editor is its own chunk, preloaded shortly after startup. A rebuild while the
// window is open makes chunks that weren't loaded yet unloadable (see lazyView.ts).
const sequenceEditor = lazyView(() => import("./sequences/SequenceEditor").then(module => module.SequenceEditor));
const SequenceEditor = sequenceEditor.View;
const EDITOR_PRELOAD_MS = 1500;
// The left sidebar's id while the sequence editor is showing. It holds the editor's navigator.
const EDITOR_SIDEBAR = "sequence-sidebar";

export function App() {
  const archives = useArchiveTabs();
  useTabShortcuts(archives.strip, archives.activeId, archives.select);
  usePasteCommands(archives.tabs, archives.activeId);
  const soundDrag = useSoundDrag(archives.tabs, archives.activeId, archives.select);
  useExportDrops();
  const [sequenceDrafts] = useState<SequenceDrafts>(() => new Map());
  useLayoutEffect(() => {
    const ids = new Set(archives.tabs.map(tab => tab.id));
    for (const key of sequenceDrafts.keys()) if (!ids.has(key.slice(0, key.lastIndexOf("/")))) sequenceDrafts.delete(key);
  }, [archives.tabs, sequenceDrafts]);
  useEffect(() => {
    const timer = window.setTimeout(sequenceEditor.preload, EDITOR_PRELOAD_MS);
    return () => window.clearTimeout(timer);
  }, []);
  const [sounds] = useState(() => new SoundDataSource((...args) => window.desktop.getSoundPage(...args)));
  const [player] = useState(() => new SoundPlayer(window.desktop));
  useLayoutEffect(() => {
    player.retain(archives.tabs.map(tab => tab.id));
    // Drop sounds an undo removed, like a paste's (soundPresence.ts)
    for (const tab of archives.tabs) player.recount(tab.id, tab.summary.sound_count);
    if (archives.tabs.length) player.prepare();
  }, [archives.tabs, player]);
  // Also drop them from inspectors, sequence editors, drafts and hidden list selections
  useGoneSounds(archives.tabs, archives.forgetSounds, sequenceDrafts);
  // Reattach on remount. StrictMode remounts once in development.
  useLayoutEffect(() => { player.attach(); return () => player.dispose(); }, [player]);
  useLayoutEffect(() => { sounds.retain(archives.tabs.map(tab => tab.id)); }, [archives.tabs, sounds]);
  useEffect(() => { forgetClosedArchives(archives.tabs.map(tab => tab.id)); }, [archives.tabs]);
  useLayoutEffect(() => () => sounds.retain([]), [sounds]);
  // Restore a tab arriving from another window before its views mount and read the state.
  // Must run after the retains above.
  const { received } = archives;
  useLayoutEffect(() => {
    for (const tab of archives.tabs) {
      if (!tab.arriving) continue;
      takeOver(tab.id, tab.arriving, sounds, sequenceDrafts);
      received(tab.id);
    }
  }, [archives.tabs, sounds, sequenceDrafts, received]);
  // The title bar lists all tabs once they don't fit the strip
  const [tabsOverflow, setTabsOverflow] = useState(false);
  const groupMatches = useGroupMatches(archives.group, archives.active?.query ?? "", archives.active?.types ?? 7);
  const archiveGroup = useMemo(() => ({ members: archives.group, matches: groupMatches, select: archives.select }),
    [archives.group, groupMatches, archives.select]);
  // Leave the tab first so the sound list and sequence editor save their state into the handoff
  const detachTab = (id: string, drop?: TabDrop): Promise<boolean> => {
    const tab = archives.tabs.find(each => each.id === id);
    if (!tab) return Promise.resolve(false);
    if (id === archives.activeId) flushSync(() => archives.leave(id));
    return archives.detach(id, handOver(tab, sounds, sequenceDrafts), drop);
  };
  const latestDetach = useRef(detachTab);
  latestDetach.current = detachTab;
  useEffect(() => window.desktop.onDetachTabRequested(({ id }) => { void latestDetach.current(id); }), []);
  // Bring the tab to the front with its sound list showing (Forward returns to the previous view).
  // The list then selects and scrolls to the sound and clears the request (revealSound.ts).
  const [reveal, setReveal] = useState<RevealRequest | null>(null);
  const reveals = useRef(0);
  const revealSound = (id: string, sound: SoundRow) => {
    if (!archives.tabs.some(tab => tab.id === id)) return;
    const nonce = ++reveals.current;
    setReveal({ id, sound, nonce });
    archives.showList(id);
    if (id !== archives.activeId) archives.select(id);
    // Expire the request so it can't fire the next time the tab is shown
    window.setTimeout(() => setReveal(current => current?.nonce === nonce ? null : current), 4000);
  };
  const latestReveal = useRef(revealSound);
  latestReveal.current = revealSound;
  const showInList = useCallback((id: string, sound: SoundRow) => latestReveal.current(id, sound), []);
  const revealed = useCallback((nonce: number) => setReveal(current => current?.nonce === nonce ? null : current), []);
  // Show a view's sounds in the list, like a player's (src/views/viewActions.ts). The view's chips
  // replace chips of the same keys and the user's words stay.
  const showViewSounds = (id: string, query: string) => {
    const tab = archives.tabs.find(each => each.id === id);
    if (!tab) return;
    archives.showList(id, withChipsOf(tab.query, query));
    if (id !== archives.activeId) archives.select(id);
  };
  const latestViewSounds = useRef(showViewSounds);
  latestViewSounds.current = showViewSounds;
  // An Alto event shows in its tab's Events view (src/views/altoStructureModel.ts)
  const showViewEvent = (id: string, focus: EventFocus) => {
    if (id !== archives.activeId) return;
    focusEvent(id, focus);
    archives.setView("events");
  };
  const latestViewEvent = useRef(showViewEvent);
  latestViewEvent.current = showViewEvent;
  const viewActions = useMemo<ViewActions>(() => ({ showSounds: (id, query) => latestViewSounds.current(id, query),
    showEvent: (id, focus) => latestViewEvent.current(id, focus) }), []);
  const latestArchives = useRef(archives);
  latestArchives.current = archives;
  // View > Reveal Selected Sound reveals the editor's sequence, else the selected sound
  useEffect(() => window.desktop.onRevealSoundRequested(({ id }) => {
    const { tabs, activeId } = latestArchives.current;
    const tab = tabs.find(each => each.id === id) ?? tabs.find(each => each.id === activeId);
    const sound = tab?.sequence ?? tab?.inspected;
    if (tab && sound) latestReveal.current(tab.id, sound);
  }), []);
  // The left sidebar remembers whether it's shown across launches. It holds the view nav, or the
  // editor's navigator while the sequence editor is showing.
  const navigator = useSidebarPlace();
  const sidebar = useSidebarLayout();
  const editing = archives.active?.sequence ? archives.active.id : null;
  useDiscordActivity(archives.active);
  const navShown = sidebar.state.shown && !editing;
  const editorSidebarOpen = sidebar.state.shown && Boolean(editing);
  const windowWidth = useWindowWidth();
  const navRef = useRef<HTMLElement>(null);
  // The inspector's open state is kept separately for the list and per tab for the editor. The
  // editor needs the room, so it starts closed there. The per-tab state is dropped when the editor closes.
  const [listInspector, setListInspector] = useState(false);
  const [editorInspector, setEditorInspector] = useState<Readonly<Record<string, boolean>>>({});
  const inspectorOpen = editing ? editorInspector[editing] ?? false : listInspector;
  const setInspectorOpen = useCallback((open: boolean | ((old: boolean) => boolean)) => {
    if (!editing) { setListInspector(open); return; }
    setEditorInspector(old => {
      const value = typeof open === "function" ? open(old[editing] ?? false) : open;
      return old[editing] === value ? old : { ...old, [editing]: value };
    });
  }, [editing]);
  useEffect(() => {
    setEditorInspector(old => {
      const gone = Object.keys(old).filter(id => !archives.tabs.some(tab => tab.id === id && tab.sequence));
      if (!gone.length) return old;
      const next = { ...old };
      for (const id of gone) delete next[id];
      return next;
    });
  }, [archives.tabs]);
  const [resizing, setResizing] = useState(false);
  const sidebarLayout = useSidebarWidths(editorSidebarOpen, inspectorOpen, Boolean(editing),
    { width: sidebar.state.editorWidth, onChange: sidebar.setEditorWidth });
  const { setShown: setSidebarShown } = sidebar;
  const navigatorAccess = useMemo(() => ({ place: navigator, open: editorSidebarOpen, show: () => setSidebarShown(true) }),
    [navigator, editorSidebarOpen, setSidebarShown]);
  // Don't animate from the defaults to the restored layout on open
  const [settled, setSettled] = useState(false);
  useEffect(() => {
    if (!sidebar.state.restored) return;
    const frame = window.requestAnimationFrame(() => setSettled(true));
    return () => window.cancelAnimationFrame(frame);
  }, [sidebar.state.restored]);
  const sidebarToggle = useRef<HTMLButtonElement>(null);
  const inspectorToggle = useRef<HTMLButtonElement>(null);
  const activeId = archives.active?.id;
  const activeSummary = archives.active?.summary;
  const activeRevision = archives.active?.editRevision ?? 0;
  const searchArchive = useMemo(() => activeId && activeSummary
    ? { id: activeId, summary: activeSummary, editRevision: activeRevision, states: () => sounds.stateSummary(activeId) } : null,
  [activeId, activeSummary, activeRevision, sounds]);

  // Move focus out of a hiding sidebar to its toolbar button. Also covers hiding from the View menu.
  useLayoutEffect(() => {
    const focused = document.activeElement;
    if (!focused || focused === document.body) return;
    if ((!navShown && navRef.current?.contains(focused))
      || (!editorSidebarOpen && document.getElementById(EDITOR_SIDEBAR)?.contains(focused))) sidebarToggle.current?.focus();
  }, [navShown, editorSidebarOpen]);

  function closeEditorSidebar() {
    sidebarToggle.current?.focus();
    sidebar.setShown(false);
  }

  // A title bar search always switches to the sound list
  function changeSearch(search: Search) {
    if (archives.active) archives.showList(archives.active.id);
    archives.setQuery(search.query);
    if (search.types !== archives.active?.types) archives.setTypes(search.types);
  }

  function closeInspector() {
    inspectorToggle.current?.focus();
    setInspectorOpen(false);
  }

  // The inspector shows the archive while nothing else is inspected, and from the nav's Archive
  // Info until another sound is. archiveFor is the inspected sound Archive Info was picked over.
  // A view can take the inspector over (SidebarTakeover), like the Banks view for its
  // instruments. Archive Info shows over that too until the view shows something again.
  const inspectorPlace = useSidebarPlace();
  const [archiveFor, setArchiveFor] = useState<string | null>(null);
  const inspected = archives.active?.inspected ?? null;
  const inspectedKey = `${archives.activeId}/${inspected?.sound_id}`;
  const archiveAsked = archiveFor === inspectedKey;
  const taken = inspectorPlace.active !== null;
  const showsArchive = inspectorOpen && Boolean(archives.active) && (archiveAsked || (!inspected && !taken));
  const inspectorAccess = useMemo(() => ({ place: inspectorPlace, open: inspectorOpen,
    show: () => { setArchiveFor(null); setInspectorOpen(true); } }), [inspectorPlace, inspectorOpen, setInspectorOpen]);

  // Archive Info shows the archive, or hides it again: back to the inspected sound or the view's
  // own inspector, else the inspector closes
  function selectNav(item: NavItem) {
    if (item !== "info") { archives.setView(item); return; }
    if (!showsArchive) {
      setArchiveFor(inspectedKey);
      setInspectorOpen(true);
    } else if (inspected || taken) setArchiveFor(null);
    else closeInspector();
  }

  return (
    <div className={styles.shell}>
      {/* Title bar, tabs and toolbar drag the window from the space between their controls */}
      <div className={styles.top} data-titlebar>
        <TitleBar query={archives.active?.query ?? ""} types={archives.active?.types ?? 7} searchArchive={searchArchive}
          onSearchChange={changeSearch} onOpenSettings={() => void window.desktop.openSettings().catch(error => showError("Couldn't open the settings", error))} searchDisabled={!archives.active}
          corner={<>{archives.tabs.length === 0 && <RestoreSession />}
            {tabsOverflow && <TabSearch tabs={archives.tabs} strip={archives.strip} activeId={archives.activeId} onSelect={archives.select} />}</>}
          end={<UpdateButton />}
          beside={<SafeModeButton archiveId={archives.activeId} safeMode={archives.active?.safeMode ?? true} onSafeModeChange={archives.setSafeMode} disabled={!archives.active} readOnly={archives.active?.readOnly ?? false} />} />
        <ArchiveTabs tabs={archives.strip} activeId={archives.activeId} opening={archives.opening} windowCount={archives.windowCount}
          actions={archives} onDetach={detachTab} onOverflowChange={setTabsOverflow} />
        <div className={styles.toolbar} role="group" aria-label="Archive controls">
          <div className={styles.toolbarStart}>
            <SidebarToggle side="left" label={editing ? "Sequence" : "Navigation"} panelId={editing ? EDITOR_SIDEBAR : NAV_ID} open={sidebar.state.shown}
              onToggle={() => sidebar.setShown()} buttonRef={sidebarToggle} />
            <NavigationControls navigation={archives.navigation} />
          </div>
          <PlayerBar player={player} onReveal={showInList} canReveal={id => archives.tabs.some(tab => tab.id === id)} archives={archives.tabs}
            activeId={archives.activeId} />
          <div className={styles.toolbarEnd}>
            <SidebarToggle side="right" label="Inspector" panelId="inspector-sidebar" open={inspectorOpen} onToggle={() => setInspectorOpen((open) => !open)} buttonRef={inspectorToggle} />
          </div>
        </div>
      </div>
      {/* Catches what the views' own boundaries miss and keeps the title bar, tabs and player usable */}
      <ViewBoundary name="window's views" resetKeys={[archives.activeId]}>
      <div className={styles.chrome} data-settling={!settled}>
        <SidebarNav archive={archives.active ?? null} shown={navShown} width={sidebar.state.width} windowWidth={windowWidth}
          controls={archives.activeId ? archivePanelId(archives.activeId) : undefined}
          onSelect={selectNav} infoShown={showsArchive} onWidth={sidebar.setWidth} onResizeActiveChange={setResizing} navRef={navRef} />
        <div
          ref={sidebarLayout.container}
          className={styles.panels}
          data-nav={navShown}
          data-left-open={editorSidebarOpen}
          data-inspector-open={inspectorOpen}
          data-resizing={resizing}
          style={{
            "--left-sidebar-size": `${sidebarLayout.widths.left}px`,
            "--right-sidebar-size": `${sidebarLayout.widths.right}px`,
            "--workspace-min-size": `${sidebarLayout.workspaceMin}px`,
          } as CSSProperties}
        >
          {/* The sequence editor portals its navigator in here */}
          <Sidebar
            id={EDITOR_SIDEBAR} side="left" title="Sequence" open={editorSidebarOpen} onClose={closeEditorSidebar}
            width={sidebarLayout.widths.left} min={sidebarLayout.min} max={sidebarLayout.max.left}
            onResize={(width) => sidebarLayout.resize("left", width)}
            onReset={() => sidebarLayout.reset("left")} onResizeActiveChange={setResizing}
            place={navigator}
          >
            <p>Loading…</p>
          </Sidebar>
          <SidebarPlaces left={navigatorAccess} right={inspectorAccess}>
          <main className={styles.workspace} aria-label="Workspace">
            <ArchiveGroupContext.Provider value={archiveGroup}>
            <ArchiveErrors />
            <RecoveryNotice />
            <MissingStreamNotice player={player} />
            <CopyToast />
            {archives.opening && <p className={styles.opening} role="status">Loading…</p>}
            {archives.tabs.map((tab) => (
              <div
                key={tab.id}
                id={archivePanelId(tab.id)}
                role="tabpanel"
                aria-labelledby={archiveTabId(tab.id)}
                hidden={tab.id !== archives.activeId}
                tabIndex={0}
                className={styles.archivePanel}
              >
                {tab.id === archives.activeId && !tab.arriving && (tab.sequence
                  ? <ViewBoundary name="sequence editor" resetKeys={[tab.id, tab.sequence.sound_id]} onReset={sequenceEditor.retry}>
                    <Suspense fallback={<p className={styles.opening}>Loading…</p>}><SequenceEditor key={`${tab.id}/${tab.sequence.sound_id}`} archive={tab} sound={tab.sequence} player={player} drafts={sequenceDrafts} onBack={archives.showSounds} onOpen={archives.openSequence} /></Suspense>
                  </ViewBoundary>
                  : tab.view === "sounds"
                    ? <ViewBoundary name="sound list" resetKeys={[tab.id]}>
                      <SoundList archive={tab} query={tab.query} types={tab.types} onTypesChange={archives.setTypes} source={sounds} player={player}
                      onSelectionChange={archives.inspect} onOpenDetails={sound => { setArchiveFor(null); archives.inspect(sound); setInspectorOpen(true); }}
                      onQueryChange={archives.setQuery} selectedSound={tab.inspected} reveal={reveal?.id === tab.id ? reveal : null} onRevealed={revealed}
                      onDragPress={soundDrag.press} />
                    </ViewBoundary>
                    : <RevealSoundContext.Provider value={showInList}>
                      <SoundPlayerContext.Provider value={player}>
                        <ViewActionsContext.Provider value={viewActions}>
                          <div className={styles.view} data-view={tab.view}>
                            <ViewBoundary name={`${tab.view} view`} resetKeys={[tab.id, tab.view]}>
                              <TabView tab={tab} />
                            </ViewBoundary>
                          </div>
                        </ViewActionsContext.Provider>
                      </SoundPlayerContext.Provider>
                    </RevealSoundContext.Provider>)}
              </div>
            ))}
            </ArchiveGroupContext.Provider>
          </main>
          </SidebarPlaces>
          <Sidebar
            id="inspector-sidebar" side="right" title="Inspector" open={inspectorOpen} onClose={closeInspector}
            place={archiveAsked ? undefined : inspectorPlace}
            width={sidebarLayout.widths.right} min={sidebarLayout.min} max={sidebarLayout.max.right}
            onResize={(width) => sidebarLayout.resize("right", width)}
            onReset={() => sidebarLayout.reset("right")} onResizeActiveChange={setResizing}
          >
            <RevealSoundContext.Provider value={showInList}>
            <InspectedSoundContext.Provider value={archives.active?.inspected ?? null}>
            <ViewBoundary name="inspector" resetKeys={[archives.active?.id, archives.active?.inspected?.sound_id, inspectorOpen, showsArchive]}>
            {showsArchive && archives.active
              ? <ArchiveInspector archive={archives.active} onReveal={archives.reveal} onOpenView={archives.setView} />
              : inspectorOpen && archives.active?.inspected?.sound_type === "STRM"
              ? <StreamInspector key={`${archives.active.id}/${archives.active.inspected.sound_id}`} archive={archives.active} sound={archives.active.inspected} player={player} />
              : inspectorOpen && archives.active?.inspected?.sound_type === "WAVE"
                ? <WaveInspector key={`${archives.active.id}/${archives.active.inspected.sound_id}`} archive={archives.active} sound={archives.active.inspected} player={player} />
                : inspectorOpen && archives.active?.inspected?.sound_type === "SEQ"
                  ? <SequenceInspector key={`${archives.active.id}/${archives.active.inspected.sound_id}`} archive={archives.active} sound={archives.active.inspected} player={player} onOpen={() => archives.openSequence(archives.active!.inspected!)} />
                  : <p>No entry selected. Select an entry.</p>}
            </ViewBoundary>
            </InspectedSoundContext.Provider>
            </RevealSoundContext.Provider>
          </Sidebar>
        </div>
      </div>
      </ViewBoundary>
      <AppMenu />
      {/* Confirms pastes from the Edit menu or a drag */}
      <RevealSoundContext.Provider value={showInList}>
        <SoundPlayerContext.Provider value={player}>
          <PasteSheetHost archives={archives.tabs} />
          <PatchSheetHost archives={archives.tabs} activeId={archives.activeId} />
          <ExportSheetHost archives={archives.tabs} activeId={archives.activeId} />
        </SoundPlayerContext.Provider>
      </RevealSoundContext.Provider>
      {/* Sound drags from this window or another one */}
      <WorkspaceDropZone />
      <SoundDragGhost drag={soundDrag} />
      <IncomingDrag tabs={archives.tabs} activeId={archives.activeId} onSelect={archives.select} />
    </div>
  );
}

/** The non-list views picked in SidebarNav */
function TabView({ tab }: { tab: ArchiveTab }) {
  switch (tab.view) {
    case "events": return <EventsView archive={tab} />;
    case "banks": return <BanksView archive={tab} />;
    case "waves": return <WavesView archive={tab} />;
    case "groups": return tab.family === "Alto" ? <AltoPacksView archive={tab} /> : <GroupsView archive={tab} />;
    case "players": return tab.family === "Alto" ? <AltoMixView archive={tab} /> : <PlayersView archive={tab} />;
    case "history": return <HistoryView archive={tab} />;
    case "problems": return <ProblemsView archive={tab} />;
    case "sounds": return null;
  }
}
