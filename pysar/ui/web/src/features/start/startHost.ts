// Host calls and events for the start page, session restore and file drops.

import type { SoundDragOutEnd } from "../../../shared/dragging";
import type { SoundDragPoint } from "../../../shared/pasting";
import { host, hostOr, on } from "../../core/hostBridge";
import { parseRecents, type RecentArchive } from "./startModel";

export const getRecents = (): Promise<RecentArchive[]> => host<unknown>("getRecents").then(parseRecents);

export const openRecent = (path: string): Promise<void> => host("openRecent", path);

export const forgetRecent = (path: string): Promise<void> => host("forgetRecent", path);

export const openFolder = (): Promise<void> => host("openFolder");

/** Fetch Pysar's version, like "2.0.0". */
export const getAppVersion = (): Promise<string> => host<string>("getAppVersion");

/** Open an https page in the browser, like Help > View source. */
export const openLink = (url: string): Promise<void> => host("openLink", url);

export const onRecentsChanged = (listener: (recents: RecentArchive[]) => void): (() => void) =>
  on<unknown>("desktop.recentsChanged", raw => listener(parseRecents(raw)));

export const getLastSession = (): Promise<{ tabs: number; windows: number } | null> => hostOr("getLastSession", null);

export const restoreSavedSession = (): Promise<void> => hostOr("restoreLastSession", undefined);

export const onSoundDragOutMove = (listener: (point: SoundDragPoint | null) => void): (() => void) =>
  on<SoundDragPoint | null>("window.dragOutMoved", listener);

export const onSoundDragOutEnd = (listener: (end: SoundDragOutEnd) => void): (() => void) =>
  on<SoundDragOutEnd>("window.dragOutEnded", listener);
