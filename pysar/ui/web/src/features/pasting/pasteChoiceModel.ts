import type { PastePlan } from "../../../shared/pasting";

/**
 * The sample format to keep in the choices. That is format itself when the
 * plan offers it and it isn't the plan's default. Otherwise null. The choices
 * read null as the default.
 */
export function keptFormat(plan: PastePlan, format: string | null): string | null {
  const formats = plan.sampleFormats.map(each => each.value);
  return format !== null && formats.includes(format) && format !== formats[0] ? format : null;
}

/**
 * Dedupes groups and sorts them in target order. The host doesn't care, but the
 * summary reads better.
 */
export function inGroupOrder(plan: PastePlan, groups: readonly number[]): number[] {
  const chosen = new Set(groups);
  return plan.groups.map(group => group.index).filter(group => chosen.has(group));
}
