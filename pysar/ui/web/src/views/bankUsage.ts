// What a bank's sequences play of its programs (desktop.getBankUsage, fetched by BanksView.tsx).
// Regions go by programUsage() in banksModel.ts, which looks keys up like the game.

import type { BankProgramUse, BankUsage } from "../../shared/banks";

export const programUse = (usage: BankUsage, program: number): BankProgramUse | undefined => usage.programs[String(program)];

/** The lowest and highest key the program's sequences play, null for none */
export function playedSpan(use: BankProgramUse | undefined): [number, number] | null {
  if (!use?.keys.length) return null;
  const keys = use.keys.map(each => each.key);
  return [Math.min(...keys), Math.max(...keys)];
}
