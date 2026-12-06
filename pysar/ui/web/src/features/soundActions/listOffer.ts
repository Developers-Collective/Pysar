// Share sound list actions with Details so the title can rename a sound and
// the type badge can change its kind.
//
// The list owns name validation and undo. While mounted it publishes these
// actions and any active rename. Without a list for the archive, Details shows
// neither control.

import { useSyncExternalStore } from "react";
import type { SoundRow } from "../../../shared/archives";
import type { Anchor } from "../../ui/menus/menuModel";
import type { KindChoices } from "./soundActionsHost";
import type { Renaming, SoundNameEditor } from "./soundActionTypes";

/** Sound list actions offered to Details for the same archive. */
export interface ListOffer {
  /** Start renaming the sound in Details' title. */
  rename(sound: SoundRow): void;

  /**
   * Show a menu at the anchor with the types the sound can become. Picking
   * one changes the sound's type.
   */
  changeKind(sound: SoundRow, at: Anchor, known: KindChoices): void;
}

/** Rename state and field actions shared with Details. */
export interface OpenRename {
  renaming: Renaming;
  edit: SoundNameEditor;
}

const offers = new Map<string, ListOffer>();
const open = new Map<string, OpenRename>();
const listeners = new Set<() => void>();

function changed(): void {
  for (const listener of listeners) {
    listener();
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);

  return () => {
    listeners.delete(listener);
  };
}

/**
 * Offer a list's actions for its archive. Return a function that withdraws
 * the offer. A newer offer for the same archive replaces the older one.
 */
export function offerActions(archiveId: string, offer: ListOffer): () => void {
  offers.set(archiveId, offer);
  changed();

  return () => {
    if (offers.get(archiveId) !== offer) {
      return;
    }

    offers.delete(archiveId);
    changed();
  };
}

/** Publish an archive's rename in progress. Pass null once it has ended. */
export function publishRename(archiveId: string, rename: OpenRename | null): void {
  if (!rename && !open.has(archiveId)) {
    return;
  }

  if (rename) {
    open.set(archiveId, rename);
  } else {
    open.delete(archiveId);
  }

  changed();
}

/**
 * Return what Details needs to act on a sound of an archive.
 *
 * offer is null while no list offers its actions for the archive. open is
 * the rename in progress, wherever its field shows, and null without one.
 */
export function useListOffer(archiveId: string): { offer: ListOffer | null; open: OpenRename | null } {
  const offer = useSyncExternalStore(subscribe, () => offers.get(archiveId) ?? null);
  const current = useSyncExternalStore(subscribe, () => open.get(archiveId) ?? null);

  return { offer, open: current };
}
