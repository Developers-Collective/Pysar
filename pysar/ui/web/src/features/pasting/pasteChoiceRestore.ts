import type { PastePlan } from "../../../shared/pasting";
import { inGroupOrder, keptFormat } from "./pasteChoiceModel";
import { defaultChoices, defaultSoundChoice, type SheetChoices, type SoundChoice } from "./pasteChoices";
import { kindsOf } from "./pasteKinds";
import { choicePlays, defaultPlayer, type PlayerChoice } from "./pastePlayers";
import { fittedLayout, streamTrackLimit } from "./streamLayout";

/**
 * Carries earlier choices over to a new plan.
 *
 * Sounds match by id and name, falling back to name. Players and groups are
 * matched by name against chosenWith, the plan the choices were made with.
 * Anything the new plan lacks is dropped. New sounds get defaults, as do sounds
 * whose kept player can't play their kind.
 */
export function keptChoices(
  choices: SheetChoices | null,
  plan: PastePlan,
  chosenWith: PastePlan | null = plan,
): SheetChoices {
  if (!choices) {
    return defaultChoices(plan);
  }

  const before = chosenWith ?? plan;
  const byKey = new Map<string, SoundChoice>();
  const byName = new Map<string, SoundChoice>();
  before.sounds.forEach((sound, index) => {
    const choice = choices.sounds[index];
    if (!choice || choice.soundId !== sound.soundId) {
      return;
    }

    byKey.set(`${sound.soundId}\u0000${sound.name}`, choice);
    if (!byName.has(sound.name)) {
      byName.set(sound.name, choice);
    }
  });
  const sounds = plan.sounds.map(sound => {
    const fallback = defaultSoundChoice(plan, sound);
    const was = byKey.get(`${sound.soundId}\u0000${sound.name}`) ?? byName.get(sound.name);
    if (!was) {
      return fallback;
    }

    const kind = kindsOf(sound).includes(was.kind) ? was.kind : fallback.kind;
    const player =
      typeof was.player === "number"
        ? sameIn(plan.players, before.players, was.player)
        : keptNew(plan, before, was.player);

    // Refit the layout to the new target's track limit.
    const layout =
      was.layout && sound.soundType === "SEQ"
        ? {
            layout: fittedLayout(was.layout, null, streamTrackLimit(plan)),
          }
        : {};
    if (player === null || !choicePlays(plan, player, kind)) {
      return {
        soundId: sound.soundId,
        include: was.include,
        player: defaultPlayer(plan, sound, kind),
        playerPicked: false,
        kind,
        ...layout,
      };
    }
    return { soundId: sound.soundId, include: was.include, player, playerPicked: was.playerPicked, kind, ...layout };
  });
  const groups =
    choices.groups === null
      ? null
      : inGroupOrder(
          plan,
          choices.groups.map(group => sameIn(plan.groups, before.groups, group)).filter(group => group !== null),
        );
  return { sounds, groups, fidelity: choices.fidelity, sampleFormat: keptFormat(plan, choices.sampleFormat) };
}

/**
 * Carries a choice to create a new player over to the new plan.
 *
 * The target may have gained a player of that name since the earlier plan
 * (before), when an earlier partial paste created it. The choice then picks
 * that player. A name that already clashed with a player in before stays a
 * new name, so the sheet still reports the clash.
 */
export function keptNew(plan: PastePlan, before: PastePlan, player: { newName: string }): PlayerChoice {
  const name = player.newName.trim();
  if (!name || before.players.some(each => each.name === name)) {
    return { newName: player.newName };
  }

  return plan.players.find(each => each.name === name)?.index ?? { newName: player.newName };
}

/**
 * The index in now of the entry that had index in before, matched by name.
 * The same index wins when its name still matches. Otherwise the first entry
 * with that name wins. Null when now has no entry with that name.
 */
export function sameIn(
  now: readonly { index: number; name: string }[],
  before: readonly { index: number; name: string }[],
  index: number,
): number | null {
  const name = before.find(each => each.index === index)?.name;
  if (name === undefined) {
    return null;
  }

  if (now.some(each => each.index === index && each.name === name)) {
    return index;
  }

  return now.find(each => each.name === name)?.index ?? null;
}
