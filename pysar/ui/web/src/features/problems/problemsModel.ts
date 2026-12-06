// Group the host's archive problems and count them for the navigation badge.
// Each group keeps the title and severity used by the Problems view.
//
// Sounds that play nothing are only "info" because games keep many on purpose.
// The badge leaves them out.

import type { ArchiveDocument } from "../../../shared/archives";
import type { ArchiveProblem, ArchiveProblems, ProblemKind, ProblemSeverity } from "../../../shared/sidebar";
import { fileKind } from "../../core/wording/words";
import { EMPTY_SOUND_DESCRIPTION, MEMORY_DESCRIPTION, PASSED_CHECKS, READ_ONLY_CHECK } from "./problemsWords";

export const PROBLEM_KINDS: readonly ProblemKind[] = ["unsaveable", "memory", "missingFile", "unreadable", "empty"];

/** Group titles and tooltips keyed by problem kind. */
export const KIND_TITLES: Record<ProblemKind, { title: string; hint: string }> = {
  unsaveable: { title: "Save blockers", hint: "" },
  memory: { title: "Memory limits", hint: MEMORY_DESCRIPTION },
  missingFile: { title: "Missing files", hint: "" },
  unreadable: { title: "Unreadable sounds", hint: "" },
  empty: { title: "Empty sounds", hint: EMPTY_SOUND_DESCRIPTION },
};

/** Related archive findings shown under one heading. */
export interface ProblemGroup {
  kind: ProblemKind;
  severity: ProblemSeverity;
  problems: ArchiveProblem[];
}

/**
 * Return a group's title, like "Memory limits". A group of missing files that
 * are all of one kind is named after that kind, like "Missing stream files".
 */
export function groupTitle(group: ProblemGroup): string {
  const title = KIND_TITLES[group.kind]?.title ?? group.kind;
  if (group.kind !== "missingFile") {
    return title;
  }

  const kinds = new Set(group.problems.map(problem => problem.fileKind ?? "file"));
  const [only] = kinds;
  return only && kinds.size === 1 ? `Missing ${fileKind(only, 2)}` : title;
}

const SEVERITY_ORDER: Record<ProblemSeverity, number> = { error: 0, warning: 1, info: 2 };

function kindRank(kind: ProblemKind): number {
  const index = PROBLEM_KINDS.indexOf(kind);
  return index < 0 ? PROBLEM_KINDS.length : index;
}

/**
 * Sort problems into one group per kind, in PROBLEM_KINDS order. Kinds the
 * page doesn't know go last. Within a group the host's order stays. A group's
 * severity is the worst severity of its problems.
 */
export function groupProblems(problems: readonly ArchiveProblem[]): ProblemGroup[] {
  const groups = new Map<ProblemKind, ProblemGroup>();
  for (const problem of problems) {
    const group = groups.get(problem.kind);
    if (!group) {
      groups.set(problem.kind, { kind: problem.kind, severity: problem.severity, problems: [problem] });
      continue;
    }

    group.problems.push(problem);
    if (SEVERITY_ORDER[problem.severity] < SEVERITY_ORDER[group.severity]) {
      group.severity = problem.severity;
    }
  }

  return [...groups.values()].sort((one, other) => kindRank(one.kind) - kindRank(other.kind));
}

/** Check whether a group starts unfolded. Info-only groups start folded. */
export const startsOpen = (group: ProblemGroup): boolean => group.severity !== "info";

/**
 * A kind of problem and how many there are, like { title: "Missing stream
 * files", count: 111 }.
 */
export interface ProblemGroupCount {
  title: string;
  count: number;
}

/**
 * Return the titles and problem counts of the Problems view's groups, the
 * worst group first. A group with a count of 0 is left out.
 *
 * Pass withInfo to count info problems too, like empty sounds. The nav badge
 * leaves those out.
 */
export function problemGroupCounts(answer: ArchiveProblems, withInfo: boolean): ProblemGroupCount[] {
  const counts: ProblemGroupCount[] = [];
  for (const group of groupProblems(answer.problems)) {
    let problems = group.problems;
    if (!withInfo) {
      problems = problems.filter(problem => problem.severity !== "info");
    }

    if (problems.length > 0) {
      counts.push({ title: groupTitle(group), count: problems.length });
    }
  }

  return counts;
}

/** A check that found nothing, for the checklist of a clean archive. */
export interface PassedCheck {
  kind: ProblemKind;
  text: string;
}

/**
 * Return the checks that found nothing, in PROBLEM_KINDS order. The memory
 * check only runs on DS archives. A read-only archive is never saved, so its
 * save check says that instead.
 */
export function passedChecks(
  groups: readonly ProblemGroup[],
  archive: Pick<ArchiveDocument, "platform" | "readOnly">,
): PassedCheck[] {
  const found = new Set(groups.map(group => group.kind));
  const passed: PassedCheck[] = [];
  for (const kind of PROBLEM_KINDS) {
    if (found.has(kind) || (kind === "memory" && archive.platform !== "DS")) {
      continue;
    }

    const text = kind === "unsaveable" && archive.readOnly ? READ_ONLY_CHECK : PASSED_CHECKS[kind];
    passed.push({ kind, text });
  }

  return passed;
}

/** Rows a group shows at first. */
export const GROUP_ROWS = 50;

/** Rows that each Show more adds. */
export const MORE_ROWS = GROUP_ROWS * 4;

/**
 * Return how many rows of a group to show. shown is how many rows Show more
 * has asked for. Leave it out to show GROUP_ROWS.
 */
export function rowsShown(group: ProblemGroup, shown: number | undefined): number {
  return Math.min(group.problems.length, shown ?? GROUP_ROWS);
}

/**
 * Return a React key that stays the same for a problem across check results.
 * A problem of a sound is keyed by its sound. Any other problem is keyed by
 * its position and message.
 */
export function problemKey(problem: ArchiveProblem, index: number): string {
  if (problem.soundId === undefined) {
    return `${problem.kind}/-${index}/${problem.message}`;
  }

  return `${problem.kind}/${problem.soundId}/`;
}
