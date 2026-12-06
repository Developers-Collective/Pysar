// Host RPC calls and events for saved versions, branches and edit history.

import type { ArchiveVersion, Branches, PatchOutcome, SoundVersion, VersionChange } from "../../../shared/sidebar";
import { host, hostOr, on } from "../../core/hostBridge";

export const getVersions = (id: string): Promise<ArchiveVersion[] | null> => hostOr("getVersions", null, id);

export const onVersionsChanged = (listener: (change: { id: string }) => void): (() => void) =>
  on<{ id: string }>("desktop.versionsChanged", listener);

export const restoreVersion = (id: string, version: string): Promise<boolean> => host("restoreVersion", id, version);

export const renameVersion = (id: string, version: string, name: string | null): Promise<void> =>
  host("renameVersion", id, version, name);

export const getVersionChanges = (id: string, version: string): Promise<VersionChange[] | null> =>
  hostOr("getVersionChanges", null, id, version);

export const compareVersions = (id: string, earlier: string, later: string | null): Promise<VersionChange[]> =>
  host("compareVersions", id, earlier, later);

export const getSoundVersions = (id: string, soundId: number): Promise<SoundVersion[]> =>
  hostOr("getSoundVersions", [], id, soundId);

export const revertChange = (
  id: string,
  earlier: string,
  later: string,
  change: VersionChange,
): Promise<PatchOutcome[]> => host("revertChange", id, earlier, later, change);

export const getBranches = (id: string): Promise<Branches | null> => hostOr("getBranches", null, id);

export const createBranch = (id: string, name: string, at: string | null): Promise<boolean> =>
  host("createBranch", id, name, at);

export const switchBranch = (id: string, name: string): Promise<boolean> => host("switchBranch", id, name);

export const renameBranch = (id: string, name: string, newName: string): Promise<void> =>
  host("renameBranch", id, name, newName);

export const deleteBranch = (id: string, name: string): Promise<boolean> => host("deleteBranch", id, name);
