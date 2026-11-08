// Groups the host's ArchiveProblems (shared/sidebar.ts) for the Problems view
// (views/ProblemsView.tsx) and counts them for the nav badge.
//
// Sounds that play nothing are only "info" because games keep many on purpose. The badge leaves
// them out.
import type { ArchiveProblem, ArchiveProblems, ProblemKind, ProblemSeverity } from "../../shared/sidebar";

export const PROBLEM_KINDS: readonly ProblemKind[] = ["unsaveable", "memory", "missingStream", "unreadable", "empty"];

/** Group title and tooltip per kind */
export const KIND_TITLES: Record<ProblemKind, { title: string; hint: string }> = {
  unsaveable: { title: "Save blockers", hint: "" },
  memory: { title: "Memory limits", hint: "DS games load files into memory sized for the archive as it shipped" },
  missingStream: { title: "Missing streams", hint: "" },
  unreadable: { title: "Unreadable sounds", hint: "" },
  empty: { title: "Empty sounds", hint: "Sounds that play nothing at all: games keep many on purpose" },
};

export interface ProblemGroup {
  kind: ProblemKind;
  severity: ProblemSeverity;
  problems: ArchiveProblem[];
}

const SEVERITY_ORDER: Record<ProblemSeverity, number> = { error: 0, warning: 1, info: 2 };

/** Groups by kind in PROBLEM_KINDS order, keeping the host's order within a group. Kinds the
    page doesn't know go last. */
export function groupProblems(problems: readonly ArchiveProblem[]): ProblemGroup[] {
  const groups = new Map<ProblemKind, ProblemGroup>();
  for (const problem of problems) {
    let group = groups.get(problem.kind);
    if (!group) groups.set(problem.kind, group = { kind: problem.kind, severity: problem.severity, problems: [] });
    group.problems.push(problem);
    if (SEVERITY_ORDER[problem.severity] < SEVERITY_ORDER[group.severity]) group.severity = problem.severity;
  }
  const rank = (kind: ProblemKind) => { const index = PROBLEM_KINDS.indexOf(kind); return index < 0 ? PROBLEM_KINDS.length : index; };
  return [...groups.values()].sort((one, other) => rank(one.kind) - rank(other.kind));
}

/** The nav badge's count of errors and warnings. null until the host's check completes, unless
    it already found some. */
export function problemCount(answer: ArchiveProblems | null | undefined): number | null {
  if (!answer) return null;
  const count = answer.problems.reduce((sum, problem) => sum + (problem.severity === "info" ? 0 : 1), 0);
  return answer.complete || count ? count : null;
}

/** Rows a group shows at first. Show more adds this many at a time. */
export const GROUP_ROWS = 50;

/** Rows to show of a group, given how many were asked for (shown) */
export function rowsShown(group: ProblemGroup, shown: number | undefined): number {
  return Math.min(group.problems.length, shown ?? GROUP_ROWS);
}

/** React key that stays the same while the problem does */
export function problemKey(problem: ArchiveProblem, index: number): string {
  return `${problem.kind}/${problem.soundId ?? `-${index}`}/${problem.soundId === undefined ? problem.message : ""}`;
}
