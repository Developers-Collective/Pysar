// The waves that the Wave picker in the Banks view's Details offers. Choices
// are grouped by wave archive and filtered by the words the user types. A
// picked choice becomes the wave that the host assigns to the regions.

import type { BankWave, BankWaveChoice, BankWavePick } from "../../../shared/banks";
import { formatSeconds, waveLabel } from "./bankRegionWords";

/**
 * A choice's unique key among the choices. That's "n3" for the bank's wave
 * 3, or "a0/12" for wave 12 of wave archive 0.
 */
export const choiceKey = (choice: BankWaveChoice): string =>
  choice.number !== null ? `n${choice.number}` : `a${choice.waveArchive?.index ?? "own"}/${choice.index}`;

/**
 * Whether choice is the bank's wave number wave, the one that the picked
 * regions play. Pass undefined while the regions play different waves.
 */
export const isCurrentWave = (choice: BankWaveChoice, wave: number | undefined): boolean =>
  choice.number !== null && choice.number === wave;

/** Return the pick that assigns the choice's wave to the picked regions. */
export function pickOf(choice: BankWaveChoice): BankWavePick {
  if (choice.number !== null) {
    return { number: choice.number };
  }

  return {
    waveArchive: choice.waveArchive?.own ? null : (choice.waveArchive?.index ?? null),
    index: choice.index ?? 0,
  };
}

/**
 * A choice's name in the picker. A wave goes by its index in its wave
 * archive, like "#12". A DS sound hardware choice names its sound, like
 * "PSG square 25%".
 */
export function choiceName(choice: BankWaveChoice): string {
  if (choice.kind === "wave" && choice.index !== null) {
    return `#${choice.index}`;
  }

  return waveLabel({ ...choice, number: choice.number ?? 0 });
}

/** Format how long a wave plays at its own pitch, like "0.14 s", or null. */
export function waveDuration(wave: Pick<BankWave, "sampleRate" | "sampleCount">): string | null {
  if (!wave.sampleRate || wave.sampleCount === null) {
    return null;
  }

  return formatSeconds(wave.sampleCount / wave.sampleRate);
}

/**
 * Group the choices under the names the picker shows, in the order that the
 * groups first appear. A wave archive's choices go under its name. The PSG's
 * squares and noise go under "DS sound hardware". The bank's own waves go
 * under "", a group without a heading: a bank that carries its waves has no
 * others to pick from.
 */
export function groupChoices(choices: readonly BankWaveChoice[]): [string, BankWaveChoice[]][] {
  const groups = new Map<string, BankWaveChoice[]>();
  for (const choice of choices) {
    const name = groupName(choice);
    const group = groups.get(name);
    if (group) {
      group.push(choice);
    } else {
      groups.set(name, [choice]);
    }
  }

  return [...groups];
}

/**
 * Keep the choices whose text holds every word of query, ignoring case. A
 * choice's text is its name, its group's name and its duration. It also
 * holds "loops" for a looping wave and "new" for a wave that the bank
 * doesn't play yet.
 */
export function filterWaveChoices(choices: readonly BankWaveChoice[], query: string): BankWaveChoice[] {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) {
    return [...choices];
  }

  return choices.filter(choice => {
    const text = choiceText(choice);
    return words.every(word => text.includes(word));
  });
}

function groupName(choice: BankWaveChoice): string {
  if (choice.kind !== "wave") {
    return "DS sound hardware";
  }

  return choice.waveArchive?.own ? "" : (choice.waveArchive?.name ?? "Waves");
}

function choiceText(choice: BankWaveChoice): string {
  const parts = [
    choiceName(choice),
    groupName(choice),
    waveDuration(choice),
    choice.loops ? "loops" : null,
    choice.number === null ? "new" : null,
  ];

  return parts.filter(Boolean).join(" ").toLowerCase();
}
