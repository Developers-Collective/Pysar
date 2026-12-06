// Group repair findings and decide which fixes can be chosen. The words for
// the Repair sheet's counts and the sound list's problem notice live here too.
//
// The sheet groups findings by how sure their fix is: certain, from the
// original archive, guesses and those without a fix. Within a group, the
// findings of one kind share a counted row because a resaved archive can have
// hundreds alike. Certain fixes and fixes from the original start chosen.
// Guesses start unchosen.

import type { ArchiveProblems } from "../../../shared/archives";
import type { Certainty, RepairCheck, RepairFinding } from "../../../shared/repairs";
import { count, plural } from "../../core/wording/words";

export type GroupName = Certainty | "lost";

const GROUP_TITLES: Record<GroupName, string> = {
  certain: "Certain",
  reference: "From the original archive",
  guess: "Guesses",
  lost: "Can't be repaired",
};

const ORDER: readonly GroupName[] = ["certain", "reference", "guess", "lost"];

/** Findings of one kind within a repair certainty group. */
export interface Cluster {
  key: string;
  findings: [RepairFinding, ...RepairFinding[]];
}

/**
 * One group of the Repair sheet: the findings whose fixes are equally sure,
 * like all guesses. The findings sit in one cluster per kind.
 */
export interface RepairGroup {
  name: GroupName;
  title: string;
  count: number;
  clusters: Cluster[];
}

const groupOf = (finding: RepairFinding): GroupName => finding.fix?.certainty ?? "lost";

/**
 * Return the Repair sheet's groups without the empty ones. The groups come in
 * the order certain, from the original, guesses and can't be repaired. Within
 * a group, the clusters keep the order in which pysar_core found their kinds.
 */
export function repairGroups(findings: readonly RepairFinding[]): RepairGroup[] {
  const byGroup = new Map<GroupName, Map<string, Cluster["findings"]>>();
  for (const finding of findings) {
    const name = groupOf(finding);
    const kinds = byGroup.get(name) ?? new Map<string, Cluster["findings"]>();
    byGroup.set(name, kinds);

    const alike = kinds.get(finding.kind);
    if (alike) {
      alike.push(finding);
    } else {
      kinds.set(finding.kind, [finding]);
    }
  }

  const groups: RepairGroup[] = [];
  for (const name of ORDER) {
    const kinds = byGroup.get(name);
    if (!kinds) {
      continue;
    }

    const clusters: Cluster[] = [];
    let total = 0;
    for (const [kind, alike] of kinds) {
      clusters.push({ key: `${name}/${kind}`, findings: alike });
      total += alike.length;
    }

    groups.push({ name, title: GROUP_TITLES[name], count: total, clusters });
  }

  return groups;
}

/** Check whether a finding has a fix that the archive can take. */
export const choosable = (finding: RepairFinding, check: Pick<RepairCheck, "readOnly">): boolean =>
  finding.fix !== null && !check.readOnly;

/** Check whether any finding has a fix that the archive can take. */
export const canRepair = (check: RepairCheck): boolean => check.findings.some(finding => choosable(finding, check));

/**
 * Return the IDs of the findings that start chosen: certain fixes and fixes
 * from the original archive.
 */
export function initialChosen(findings: readonly RepairFinding[]): Set<number> {
  return new Set(
    findings.filter(finding => finding.fix && finding.fix.certainty !== "guess").map(finding => finding.id),
  );
}

/**
 * Return the IDs of the chosen findings that a repair applies, in the check's
 * order. A chosen finding that can't be chosen any more is left out.
 */
export function chosenIds(chosen: ReadonlySet<number>, check: RepairCheck): number[] {
  return check.findings
    .filter(finding => chosen.has(finding.id) && choosable(finding, check))
    .map(finding => finding.id);
}

/**
 * Return chosen with the findings turned on or off. A finding that can't be
 * chosen stays as it was.
 */
export function setChosen(
  chosen: ReadonlySet<number>,
  findings: readonly RepairFinding[],
  on: boolean,
  check: RepairCheck,
): Set<number> {
  const next = new Set(chosen);
  for (const finding of findings) {
    if (!choosable(finding, check)) {
      continue;
    }

    if (on) {
      next.add(finding.id);
    } else {
      next.delete(finding.id);
    }
  }

  return next;
}

/**
 * Tell whether all, some or none of a cluster's choosable findings are
 * chosen. Findings that can't be chosen don't count.
 */
export function clusterState(
  cluster: Cluster,
  chosen: ReadonlySet<number>,
  check: RepairCheck,
): "all" | "some" | "none" {
  const choices = cluster.findings.filter(finding => choosable(finding, check));
  const on = choices.filter(finding => chosen.has(finding.id)).length;
  if (on === 0) {
    return "none";
  }

  return on === choices.length ? "all" : "some";
}

const problems = (value: number): string => plural(value, "problem");
const problemsFound = (value: number): string => `${problems(value)} found`;

/** Format the Repair button's label, like "Repair 4 problems" or "Repair". */
export function repairLabel(chosen: number): string {
  if (chosen === 0) {
    return "Repair";
  }

  return `Repair ${problems(chosen)}`;
}

/** Format the toast shown after a repair, like "Repaired 4 problems." */
export const repairedToast = (repaired: number): string => `Repaired ${problems(repaired)}.`;

/**
 * Return the text beside the archive's name in the Repair sheet. It is a busy
 * label while the check runs, then the count, like "4 problems found". Return
 * null when the check failed or found nothing.
 */
export function checkSummary(check: RepairCheck | null, failed: boolean): string | null {
  if (failed) {
    return null;
  }

  if (!check) {
    return "Checking…";
  }

  return check.findings.length ? problemsFound(check.findings.length) : null;
}

/**
 * Format the text after a cluster's first message, like "and 699 more".
 * Return null for a cluster of one finding.
 */
export const moreLikeIt = (cluster: Cluster): string | null =>
  cluster.findings.length > 1 ? `and ${count(cluster.findings.length - 1)} more` : null;

/**
 * Return the sound list's notice of an archive's problems, like "361 problems
 * found". Return null for an archive without problems and for one whose
 * diagnosis hasn't finished.
 *
 * The notice names where the problems came from when that is certain. An
 * archive read past damage gets "Read past damage: 4 problems". When every
 * problem only changes how data is stored, the notice reads "Saved by another
 * tool: 4 problems". Other tools leave such problems behind, like padding
 * counted in file sizes.
 *
 * short holds the count alone, like "4 problems", for a narrow list.
 */
export function openNotice(
  found: ArchiveProblems | null | undefined,
  damaged: boolean,
): { text: string; short: string } | null {
  if (!found || found.count <= 0) {
    return null;
  }

  const short = problems(found.count);
  if (damaged) {
    return { text: `Read past damage: ${short}`, short };
  }

  if (found.storedOnly) {
    return { text: `Saved by another tool: ${short}`, short };
  }

  return { text: problemsFound(found.count), short };
}

/**
 * Format the note beside Check archive in the command list, like "361 problems
 * found". The note counts the same problems as the sound list's notice.
 */
export const problemsNote = (found: ArchiveProblems | null | undefined): string | null =>
  found && found.count > 0 ? problemsFound(found.count) : null;

/** Number of findings an opened cluster lists before Show all. */
export const SUB_ROWS = 200;

/**
 * Return the findings that an opened cluster lists and how many it leaves
 * out. Pass all once the user picks Show all.
 */
export function subRows(cluster: Cluster, all: boolean): { shown: RepairFinding[]; more: number } {
  const shown = all ? cluster.findings : cluster.findings.slice(0, SUB_ROWS);
  return { shown, more: cluster.findings.length - shown.length };
}

/**
 * Check whether the sheet offers Choose original archive. With the original,
 * the fixes copy lost values back and the check finds invented names.
 */
export const offersOriginal = (check: RepairCheck): boolean => check.canUseOriginal && !check.readOnly;
