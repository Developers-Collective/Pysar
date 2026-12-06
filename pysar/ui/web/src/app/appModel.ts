import type { SoundRow } from "../../shared/archives";
import { showError } from "../core/pageErrors";
import type { ArchiveTab, TabView } from "../core/workspace/tabState";
import type { useArchiveTabs } from "../core/workspace/useArchiveTabs";
import type { useSoundDrag } from "../features/pasting/useSoundDrag";
import { fileShows } from "../features/singleFiles/singleFilesModel";
import type { SidebarPlace } from "../ui/sidebar/Sidebar";

export type Archives = ReturnType<typeof useArchiveTabs>;
export type SoundDrag = ReturnType<typeof useSoundDrag>;

/** Lets a view fill a sidebar and ask the window to show it. */
export interface SidebarAccess {
  place: SidebarPlace;
  open: boolean;
  show(): void;
}

export const NO_SOUND_SELECTED = "No sound selected. Pick one in the list to see its details.";
const SETTINGS_OPEN_FAILED = "Couldn't open the settings";

/** Name a failed view in the error boundary's report. */
export function viewBoundaryName(view: string): string {
  return `${view} view`;
}

/** Open the settings window and report failure in this archive window. */
export function openSettings(): void {
  void window.desktop.openSettings().catch(error => showError(SETTINGS_OPEN_FAILED, error));
}

/** Per-editor Details preferences. A missing entry means closed. */
export type EditorInspectors = Readonly<Record<string, boolean>>;
export type OpenInspector = boolean | ((open: boolean) => boolean);

/** Return the keys of drafts whose archive closed. Keys end in /soundId. */
export function closedDraftKeys(keys: Iterable<string>, archiveIds: readonly string[]): string[] {
  const open = new Set(archiveIds);

  return Array.from(keys).filter(key => {
    const archiveId = key.slice(0, key.lastIndexOf("/"));
    return !open.has(archiveId);
  });
}

/** Apply a Details toggle without replacing an unchanged preference map. */
export function updateEditorInspector(current: EditorInspectors, id: string, open: OpenInspector): EditorInspectors {
  const value = typeof open === "function" ? open(current[id] ?? false) : open;

  return current[id] === value ? current : { ...current, [id]: value };
}

/** Forget a preference when its editor closes, even if the tab stays open. */
export function retainEditorInspectors(
  current: EditorInspectors,
  tabs: readonly Pick<ArchiveTab, "id" | "sequence">[],
): EditorInspectors {
  const gone = Object.keys(current).filter(id => !tabs.some(tab => tab.id === id && tab.sequence));
  if (!gone.length) {
    return current;
  }

  const next = { ...current };
  for (const id of gone) {
    delete next[id];
  }

  return next;
}

/**
 * Return whether Details shows Archive Info. It does by default while no
 * sound is selected and no view fills the sidebar. An explicit request shows
 * it over either of those until dismissed.
 */
export function showsArchiveDetails(
  open: boolean,
  hasArchive: boolean,
  archiveAsked: boolean,
  hasSound: boolean,
  taken: boolean,
): boolean {
  return open && hasArchive && (archiveAsked || (!hasSound && !taken));
}

type RevealTab = Pick<ArchiveTab, "id" | "sequence" | "inspected">;

/**
 * Resolve the host's Reveal Selected Sound request to a tab and its sound.
 *
 * A missing tab falls back to the active one. An open sequence takes
 * precedence over the list selection. No selection returns null.
 */
export function requestedSound(
  tabs: readonly RevealTab[],
  requestedId: string | null,
  activeId: string | null,
): { id: string; sound: SoundRow } | null {
  const tab = tabs.find(each => each.id === requestedId) ?? tabs.find(each => each.id === activeId);
  const sound = tab?.sequence ?? tab?.inspected;

  return tab && sound ? { id: tab.id, sound } : null;
}

/** The content that replaces the workspace inside an active archive tab. */
export type ArchiveContent =
  | { kind: "sequence"; sound: SoundRow }
  | { kind: "file" }
  | { kind: "sounds" }
  | { kind: "view"; view: TabView };

/** Choose a tab's content, or null until an incoming handoff is restored. */
export function archiveContent(tab: ArchiveTab): ArchiveContent | null {
  if (tab.arriving) {
    return null;
  }

  if (tab.sequence) {
    return { kind: "sequence", sound: tab.sequence };
  }

  // A single file without sounds opens its banks or waves instead.
  const shows = fileShows(tab);
  const view = shows === "banks" || shows === "waves" ? shows : tab.view;
  if (view !== "sounds") {
    return { kind: "view", view };
  }

  return { kind: shows === "sound" ? "file" : "sounds" };
}
