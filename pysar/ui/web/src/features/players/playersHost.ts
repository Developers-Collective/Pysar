// Host RPC calls for the Players view.

import type { PlayerDetails, PlayerEditResult, PlayerList, PlayerPatch } from "../../../shared/players";
import { host, hostOr } from "../../core/hostBridge";
import { type ListHost, listHostOf } from "../../ui/itemViews/useListEdits";

export const getPlayers = (id: string): Promise<PlayerList | null> => hostOr("getPlayers", null, id);

export const getPlayer = (id: string, playerIndex: number): Promise<PlayerDetails | null> =>
  hostOr("getPlayer", null, id, playerIndex);

export const editPlayer = (
  id: string,
  playerIndex: number,
  patch: PlayerPatch,
  revision?: number,
): Promise<PlayerEditResult> =>
  host("editPlayer", id, playerIndex, patch, ...(revision === undefined ? [] : [revision]));

/** The host calls that add, move and delete an archive's players. */
export const playerListHost = (id: string): ListHost => listHostOf(id, "Player");
