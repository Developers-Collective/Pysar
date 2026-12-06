import type { PastePlan, PasteSoundPlan } from "../../../shared/pasting";
import { count, noun } from "../../core/wording/words";
import type { SheetChoices, SoundChoice } from "./pasteChoices";
import { KIND_ORDER, kindNoun, kindsOf } from "./pasteKinds";
import {
  choicePlays,
  freshPlayerName,
  type PlanPlayer,
  type PlayerChoice,
  playerPlays,
  playerValue,
} from "./pastePlayers";
import { unchangedSounds } from "./transferWords";

/**
 * What BulkBar's controls show for the selected sounds. Sounds that the
 * plan blocks are left out.
 */
export interface BulkState {
  count: number;

  /** Union of the types the sounds can become, in KIND_ORDER. */
  kinds: string[];

  /** Shared type, null if mixed. */
  kind: string | null;

  /** The player select's shared value, like "2" or "new". "" if mixed. */
  player: string;

  /** Shared new-player name, null if the sounds don't all share one. */
  newName: string | null;
  include: boolean | "some";
}

function chosenPairs(plan: PastePlan, choices: SheetChoices, ids: ReadonlySet<number>) {
  const found: { sound: PasteSoundPlan; choice: SoundChoice }[] = [];
  plan.sounds.forEach((sound, index) => {
    const choice = choices.sounds[index];
    if (!sound.blocked && choice && ids.has(sound.soundId)) {
      found.push({ sound, choice });
    }
  });
  return found;
}

export function bulkState(plan: PastePlan, choices: SheetChoices, ids: ReadonlySet<number>): BulkState {
  const pairs = chosenPairs(plan, choices, ids);
  const kinds = new Set<string>();
  for (const { sound } of pairs) {
    for (const kind of kindsOf(sound)) {
      kinds.add(kind);
    }
  }
  const one = <T>(values: T[]): T | null =>
    values.length && values.every(value => value === values[0]) ? (values[0] ?? null) : null;
  const players = pairs.map(({ choice }) => playerValue(choice.player));
  const names = pairs.map(({ choice }) => (typeof choice.player === "number" ? null : choice.player.newName));
  const includes = pairs.map(({ choice }) => choice.include);
  return {
    count: pairs.length,
    kinds: [...kinds].sort((a, b) => order(a) - order(b)),
    kind: one(pairs.map(({ choice }) => choice.kind)),
    player: one(players) ?? "",
    newName: names.every(name => name !== null) ? one(names) : null,
    include: includes.every(Boolean) ? true : includes.some(Boolean) ? "some" : false,
  };
}

const order = (kind: string) => {
  const at = KIND_ORDER.indexOf(kind);
  return at < 0 ? KIND_ORDER.length : at;
};

/**
 * How many of the selected sounds can't become kind. A bulk change to that
 * type leaves those sounds unchanged.
 *
 * A null kind stands for each sound's original type and counts none.
 */
export function kindSkips(
  plan: PastePlan,
  choices: SheetChoices,
  ids: ReadonlySet<number>,
  kind: string | null,
): number {
  if (kind === null) {
    return 0;
  }

  return chosenPairs(plan, choices, ids).filter(({ sound }) => !kindsOf(sound).includes(kind)).length;
}

/** Target players that can play at least one selected sound's type. */
export function bulkPlayers(plan: PastePlan, choices: SheetChoices, ids: ReadonlySet<number>): PlanPlayer[] {
  const kinds = new Set(chosenPairs(plan, choices, ids).map(({ choice }) => choice.kind));
  return plan.players.filter(player => [...kinds].some(kind => playerPlays(player, kind)));
}

/**
 * How many of the selected sounds the player can't play. A DS stream player
 * can't play a sequence, for one. A bulk change to that player leaves those
 * sounds unchanged.
 *
 * The count is 0 for a new player and for null, the suggested player.
 */
export function playerSkips(
  plan: PastePlan,
  choices: SheetChoices,
  ids: ReadonlySet<number>,
  player: PlayerChoice | null,
): number {
  if (player === null || typeof player !== "number") {
    return 0;
  }

  return chosenPairs(plan, choices, ids).filter(({ choice }) => !choicePlays(plan, player, choice.kind)).length;
}

/**
 * The name to offer when the selected sounds get one new player together.
 *
 * It's the new-player name that a selected sound already has. If none has
 * one, it's the first name the plan suggests for a selected sound. If the
 * plan suggests none, it's a fresh name like "PLAYER_NEW".
 */
export function bulkNewName(plan: PastePlan, choices: SheetChoices, ids: ReadonlySet<number>): string {
  const pairs = chosenPairs(plan, choices, ids);
  for (const { choice } of pairs) {
    if (typeof choice.player !== "number" && choice.player.newName.trim()) {
      return choice.player.newName;
    }
  }

  for (const { sound } of pairs) {
    if (sound.newPlayer) {
      return sound.newPlayer;
    }
  }

  return freshPlayerName(plan);
}

export function skippedNote(skipped: number, kind: string): string | null {
  return skippedWords(skipped, `become ${kindNoun(kind)}`);
}

export function skippedPlayerNote(skipped: number, player: string): string | null {
  return skippedWords(skipped, `play with ${player}`);
}

function skippedWords(skipped: number, what: string): string | null {
  if (skipped <= 0) {
    return null;
  }

  return unchangedSounds(count(skipped), what, noun(skipped, "stays", "stay"));
}
