// Wording for Replace waves, the sheet that lists the waves a sequence sound
// plays and replaces them one by one.

import { plural } from "../../core/wording/words";

/** The sheet's title, like "Replace waves of #324 SE_VOC_LU_SLIDE". */
export const wavesTitle = (sound: string): string => `Replace waves of ${sound}`;
export const FINDING_WAVES = "Finding the waves it plays…";
export const NO_WAVES = "Its notes play no wave of a wave archive.";
export const MAY_PLAY_MORE = "Pysar can't follow all of its notes. It may play more waves than these.";
export const SHARED_NOTE = "A replaced wave changes for every sound that plays it.";
export const REPLACE_WAVE_HINT = "Replace this wave's audio with a file";
export const PLAY_WAVE = "Play this wave";
export const STOP_WAVE = "Stop";
export const HARDWARE_WAVE = "The DS's sound hardware makes this wave. It has no audio to replace.";
export const NOT_IN_ARCHIVE = "This wave is in no wave archive. Replace it in the Banks view.";

/** Where a wave is played from, like "Program 3 of BANK_SE_VOC". */
export const playedFrom = (program: number, bank: string): string => `Program ${program} of ${bank}`;

/** The mark of a wave that more than the sound plays, like "Shared". */
export const SHARED = "Shared";

/** The Shared mark's tooltip. It says what else plays the wave. */
export const sharedTitle = (others: number): string =>
  others === 1
    ? "Another program or wave sound plays it. It changes there too."
    : `${plural(others, "other program")} or wave sounds play it. It changes there too.`;

/** The toast after the sheet closes, like "Replaced 2 waves of #324 NAME." */
export const wavesReplaced = (waves: number, sound: string): string =>
  waves === 1 ? `Replaced a wave of ${sound}.` : `Replaced ${plural(waves, "wave")} of ${sound}.`;

/** A failed replace, like "Couldn't replace Wave #32. The file is empty.". */
export const replaceFailed = (wave: string, error: string): string => `Couldn't replace ${wave}. ${error}`;
