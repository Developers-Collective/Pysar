import type { PastePlan, PasteSoundPlan, PasteSuggestion } from "../../../shared/pasting";
import { ownKind } from "./pasteKinds";
import { PLAYER_NAME_CHARACTERS, PLAYER_NAME_START, playerAlreadyExists } from "./transferWords";

/** A target player index, or a new player by name. */
export type PlayerChoice = number | { newName: string };

export type PlanPlayer = PastePlan["players"][number];

/**
 * The plan's suggestion for kind. Falls back to the sound's own fields for
 * plans without per-kind suggestions.
 */
export function suggestionFor(sound: PasteSoundPlan, kind: string): PasteSuggestion {
  return (
    sound.suggestions?.[kind] ?? {
      player: sound.player,
      newPlayer: sound.newPlayer,
      newPlayerGroups: sound.newPlayerGroups ?? [],
    }
  );
}

/**
 * Whether player can play kind. On the DS stream players only play streams and
 * the others never do. Players without kinds play everything.
 */
export function playerPlays(player: PlanPlayer, kind: string): boolean {
  return !player.kinds || player.kinds.includes(kind);
}

/**
 * Like playerPlays for a choice. New players always qualify since they take
 * their first sound's type.
 */
export function choicePlays(plan: PastePlan, player: PlayerChoice, kind: string): boolean {
  if (typeof player !== "number") {
    return true;
  }

  const found = plan.players.find(each => each.index === player);
  return found !== undefined && playerPlays(found, kind);
}

/**
 * The player a sound gets by default when pasted as kind. That is the
 * suggested player if it plays kind, else the suggested new player. Next
 * comes the first target player that plays kind, then a new player with a
 * free name.
 */
export function defaultPlayer(plan: PastePlan, sound: PasteSoundPlan, kind: string = ownKind(sound)): PlayerChoice {
  const suggestion = suggestionFor(sound, kind);
  if (suggestion.player !== null && choicePlays(plan, suggestion.player, kind)) {
    return suggestion.player;
  }

  if (suggestion.newPlayer) {
    return { newName: suggestion.newPlayer };
  }

  const first = plan.players.find(player => playerPlays(player, kind));
  return first ? first.index : { newName: freshPlayerName(plan) };
}

export function freshPlayerName(plan: PastePlan, base = "PLAYER_NEW"): string {
  const taken = new Set(plan.players.map(player => player.name));
  if (!taken.has(base)) {
    return base;
  }

  for (let number = 1; ; number++) {
    if (!taken.has(`${base}_${number}`)) {
      return `${base}_${number}`;
    }
  }
}

const IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_]*$/;

/**
 * Why name isn't valid for a new player, or null. It must be an identifier not
 * taken by a target player. Sounds with the same new name share one player.
 */
export function newPlayerProblem(plan: PastePlan, name: string): string | null {
  const trimmed = name.trim();
  if (!trimmed) {
    return "Enter a player name.";
  }

  if (!IDENTIFIER.test(trimmed)) {
    return /^[0-9]/.test(trimmed) ? PLAYER_NAME_START : PLAYER_NAME_CHARACTERS;
  }

  if (plan.players.some(player => player.name === trimmed)) {
    return playerAlreadyExists(trimmed);
  }

  return null;
}

export function playerLabel(plan: PastePlan, player: PlayerChoice): string {
  if (typeof player !== "number") {
    return `${player.newName.trim() || "New player"} (new)`;
  }

  return plan.players.find(each => each.index === player)?.name ?? `PLAYER_${player}`;
}

/** The player's <select> value: its index, or "new". */
export function playerValue(player: PlayerChoice): string {
  return typeof player === "number" ? String(player) : "new";
}

export const samePlayer = (a: PlayerChoice, b: PlayerChoice) =>
  typeof a === "number" || typeof b === "number" ? a === b : a.newName === b.newName;
