import type { PastePlan, PasteSoundPlan } from "../../shared/pasting";
import type { SheetChoices, SoundChoice } from "./pasteChoices";
import { KIND_ORDER, kindNoun, kindsOf } from "./pasteKinds";
import { choicePlays, freshPlayerName, playerPlays, playerValue, type PlanPlayer, type PlayerChoice } from "./pastePlayers";

/** BulkBar state for the selected, unblocked sounds. */
export interface BulkState {
  count: number;
  /** Union of the types they can become, in KIND_ORDER. */
  kinds: string[];
  /** Shared type, null if mixed. */
  kind: string | null;
  /** Shared playerValue, "" if mixed. */
  player: string;
  /** Shared new-player name, null if they don't all share one. */
  newName: string | null;
  include: boolean | "some";
}

function chosenPairs(plan: PastePlan, choices: SheetChoices, ids: ReadonlySet<number>) {
  const found: { sound: PasteSoundPlan; choice: SoundChoice }[] = [];
  plan.sounds.forEach((sound, index) => {
    const choice = choices.sounds[index];
    if (!sound.blocked && choice && ids.has(sound.soundId)) found.push({ sound, choice });
  });
  return found;
}

export function bulkState(plan: PastePlan, choices: SheetChoices, ids: ReadonlySet<number>): BulkState {
  const pairs = chosenPairs(plan, choices, ids);
  const kinds = new Set<string>();
  for (const { sound } of pairs) for (const kind of kindsOf(sound)) kinds.add(kind);
  const one = <T>(values: T[]): T | null => values.length && values.every(value => value === values[0]) ? values[0] ?? null : null;
  const players = pairs.map(({ choice }) => playerValue(choice.player));
  const names = pairs.map(({ choice }) => typeof choice.player === "number" ? null : choice.player.newName);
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

/** Selected sounds that can't become kind and will be left unchanged. */
export function kindSkips(plan: PastePlan, choices: SheetChoices, ids: ReadonlySet<number>, kind: string | null): number {
  if (kind === null) return 0;
  return chosenPairs(plan, choices, ids).filter(({ sound }) => !kindsOf(sound).includes(kind)).length;
}

/** Target players that can play at least one selected sound's type. */
export function bulkPlayers(plan: PastePlan, choices: SheetChoices, ids: ReadonlySet<number>): PlanPlayer[] {
  const kinds = new Set(chosenPairs(plan, choices, ids).map(({ choice }) => choice.kind));
  return plan.players.filter(player => [...kinds].some(kind => playerPlays(player, kind)));
}

/** Selected sounds the player can't play (a DS stream player for a sequence, say). They'll be
    left unchanged. */
export function playerSkips(plan: PastePlan, choices: SheetChoices, ids: ReadonlySet<number>, player: PlayerChoice | null): number {
  if (player === null || typeof player !== "number") return 0;
  return chosenPairs(plan, choices, ids).filter(({ choice }) => !choicePlays(plan, player, choice.kind)).length;
}

/** Name for a shared new player: one a selected sound already has, else the first one's
    suggestion, else a fresh name. */
export function bulkNewName(plan: PastePlan, choices: SheetChoices, ids: ReadonlySet<number>): string {
  const pairs = chosenPairs(plan, choices, ids);
  for (const { choice } of pairs) if (typeof choice.player !== "number" && choice.player.newName.trim()) return choice.player.newName;
  for (const { sound } of pairs) if (sound.newPlayer) return sound.newPlayer;
  return freshPlayerName(plan);
}

export function skippedNote(skipped: number, kind: string): string | null {
  return skippedWords(skipped, `become ${kindNoun(kind)}`);
}

export function skippedPlayerNote(skipped: number, player: string): string | null {
  return skippedWords(skipped, `play with ${player}`);
}

function skippedWords(skipped: number, what: string): string | null {
  if (skipped <= 0) return null;
  return `${skipped === 1 ? "1 of them" : `${skipped.toLocaleString("en-US")} of them`} can't ${what} and ${skipped === 1 ? "stays" : "stay"} as before`;
}
