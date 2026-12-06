import type {
  ArchiveChange,
  ArchiveError,
  ArchiveState,
  SoundFilters,
  SoundPage,
  SoundRow,
  TabDetach,
  TabDrop,
  TabHandoff,
} from "../../../shared/archives";
import type { FileSearchMode, FileSearchResult } from "../../../shared/playback";
import type { ArchiveProblems, EditHistory, HistoryJump, Recovery } from "../../../shared/sidebar";
import { host, hostOr, on } from "../hostBridge";
import { soundQuery } from "../search/soundSearch";

export const getArchiveState = (): Promise<ArchiveState> => host("getArchiveState");

export const onArchiveStateChange = (listener: (state: ArchiveState) => void): (() => void) =>
  on<ArchiveState>("desktop.archiveState", listener);

export const onArchiveError = (listener: (error: ArchiveError) => void): (() => void) =>
  on<ArchiveError>("desktop.archiveError", listener);

export const onArchiveChange = (listener: (change: ArchiveChange) => void): (() => void) =>
  on<ArchiveChange>("desktop.archiveChanged", listener);

export const openArchive = (): Promise<void> => host("openArchive");

export const selectArchive = (id: string): Promise<void> => host("selectArchive", id);

export const closeArchive = (id: string): Promise<boolean> => host("closeArchive", id);

export const closeOtherArchives = (id: string): Promise<boolean> => host("closeOtherArchives", id);

export const moveArchiveTab = (id: string, index: number): Promise<void> => host("moveArchiveTab", id, index);

export const detachArchiveTab = (id: string, handoff: TabHandoff, drop?: TabDrop): Promise<TabDetach> =>
  hostOr("detachArchiveTab", "none", id, handoff, drop);

export const receivedArchiveTab = (id: string): Promise<void> => hostOr("receivedArchiveTab", undefined, id);

export const onDetachTabRequested = (listener: (request: { id: string }) => void): (() => void) =>
  on<{ id: string }>("desktop.detachTabRequested", listener);

export const onRevealSoundRequested = (listener: (request: { id: string | null }) => void): (() => void) =>
  on<{ id: string | null }>("desktop.revealSoundRequested", listener);

export const revealArchive = (id: string): Promise<void> => host("revealArchive", id);

export const renameArchiveTab = (id: string, name: string | null): Promise<void> => host("renameArchiveTab", id, name);

export const saveArchive = (id: string, saveAs = false): Promise<boolean> => host("saveArchive", id, saveAs);

export const getSoundPage = (
  id: string,
  offset: number,
  limit: number,
  query: string,
  types = 7,
): Promise<SoundPage | null> => host("getSoundPage", id, offset, limit, soundQuery(query, types));

export const getSoundFilters = (id: string): Promise<SoundFilters> =>
  hostOr("getSoundFilters", { players: [], banks: [], groups: [] }, id);

export const getSoundRow = (id: string, soundId: number): Promise<SoundRow | null> => host("getSoundRow", id, soundId);

export const onSoundRowsChanged = (listener: (change: { id: string }) => void): (() => void) =>
  on<{ id: string }>("desktop.soundRowsChanged", listener);

export const getHistory = (id: string): Promise<EditHistory | null> => hostOr("getHistory", null, id);

export const jumpToHistory = (id: string, position: number, revision?: number): Promise<HistoryJump> =>
  host("jumpToHistory", id, position, revision);

export const getProblems = (id: string): Promise<ArchiveProblems | null> => hostOr("getProblems", null, id);

export const onProblemsChanged = (listener: (change: { id: string }) => void): (() => void) =>
  on<{ id: string }>("desktop.problemsChanged", listener);

export const getRecoveries = (): Promise<Recovery[]> => hostOr("getRecoveries", []);

export const recover = (id: string): Promise<boolean> => host("recover", id);

export const discardRecovery = (id: string): Promise<void> => host("discardRecovery", id);

export const locateMissingFile = (
  id: string,
  storedPath: string | null,
  mode: FileSearchMode = "file",
): Promise<FileSearchResult> => host("locateMissingFile", id, storedPath, mode);
