// Host RPC calls and events for shell chrome: updates, sidebar layout,
// Discord Rich Presence and menu-dispatched commands.

import type { UpdateOffer } from "../../shared/desktop";
import type { SidebarLayoutReport } from "../../shared/sidebarLayout";
import { host, hostOr, on } from "../core/hostBridge";

export const getUpdate = (): Promise<UpdateOffer | null> => hostOr("getUpdate", null);

export const onUpdateChanged = (listener: (offer: UpdateOffer | null) => void): (() => void) =>
  on<UpdateOffer | null>("desktop.updateChanged", listener);

/** Call listener when a manual update check finds a release to show. */
export const onUpdateRequested = (listener: (offer: UpdateOffer) => void): (() => void) =>
  on<UpdateOffer>("desktop.updateRequested", listener);

export const openUpdate = (): Promise<void> => hostOr("openUpdate", undefined);

export const skipUpdate = (): Promise<void> => hostOr("skipUpdate", undefined);

export const setActivity = (
  view: string | null,
  soundType: string | null,
  platform: string | null,
  readOnly: boolean,
): Promise<void> => hostOr("setActivity", undefined, view, soundType, platform, readOnly);

export const getSidebarLayout = (): Promise<unknown> => hostOr("getSidebarLayout", null);

export const setSidebarLayout = (layout: SidebarLayoutReport): Promise<void> =>
  hostOr("setSidebarLayout", undefined, layout);

export const onSidebarToggleRequested = (listener: () => void): (() => void) =>
  on("desktop.sidebarToggleRequested", () => listener());

export const runHostCommand = (id: string): Promise<boolean> => host("runCommand", id);

export const onCommandRequested = (listener: (payload: { command?: unknown }) => void): (() => void) =>
  on<{ command?: unknown }>("desktop.commandRequested", listener);
