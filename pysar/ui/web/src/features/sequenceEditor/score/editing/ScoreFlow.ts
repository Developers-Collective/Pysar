import type { ScoreSource } from "./ScoreSource";

interface SourceLabels {
  stored: Map<string, number>;
  local: Map<string, Map<string, number>>;
  scopes: string[];
}

/** Resolve labels and inspect control flow without running the sequence. */
export class ScoreFlow {
  private readonly owner: ScoreSource;
  constructor(owner: ScoreSource) {
    this.owner = owner;
  }

  private labels: SourceLabels | null = null;

  private referenceLines: Map<number, number[]> | null = null;

  /**
   * Map each label's line to the lines of the jumps, calls and open_tracks
   * that target the label.
   */
  references(): Map<number, number[]> {
    if (!this.referenceLines) {
      this.referenceLines = new Map();
      for (let line = 1; line <= this.owner.lines.length; line++) {
        const code = this.owner.code(line);
        const target = code.opens
          ? this.argument(line, 1)
          : code.cut === "jump" || code.cut === "call"
            ? this.argument(line, 0)
            : null;
        if (target === null) {
          continue;
        }

        const at = this.resolve(target, line);
        if (at === null) {
          continue;
        }

        const list = this.referenceLines.get(at);
        if (list) {
          list.push(line);
        } else {
          this.referenceLines.set(at, [line]);
        }
      }
    }
    return this.referenceLines;
  }

  /**
   * Whether a loop's body or anything that the body calls switches notewait.
   *
   * line is the line of the loop's loop_start or loop_end. The answer is also
   * true when Pysar can't follow the body.
   */
  loopSwitches(line: number): boolean {
    const step = this.owner.code(line).cut === "loop_start" ? 1 : -1;
    const calls: number[] = [];
    for (let at = line + step; at >= 1 && at <= this.owner.lines.length; at += step) {
      const code = this.owner.code(at);
      if (code.kind === "switch" || code.cut === "switch" || code.kind === "label") {
        return true;
      }

      if (code.cut === (step > 0 ? "loop_end" : "loop_start")) {
        return calls.length ? this.switchesFrom(calls) : false;
      }

      if (code.cut === "call") {
        const target = this.resolve(this.argument(at, 0), at);
        if (target === null) {
          return true;
        }

        calls.push(target);
      } else if (code.kind === "cut" && code.cut !== "wait") {
        return true;
      }
    }
    return true;
  }

  /**
   * Whether code from these lines on switches notewait, following jumps and
   * calls up to ret or fin.
   */
  switchesFrom(starts: number[]): boolean {
    const seen = new Set<number>();
    const queue = [...starts];
    let budget = 50_000;
    while (queue.length) {
      for (let line = queue.pop()!; line <= this.owner.lines.length; line++) {
        if (seen.has(line)) {
          break;
        }

        seen.add(line);
        if (--budget < 0) {
          return true;
        }

        const code = this.owner.code(line);
        if (code.kind === "switch" || code.cut === "switch") {
          return true;
        }

        if (code.kind !== "cut") {
          continue;
        }

        if (code.cut === "jump" || code.cut === "call") {
          const target = this.resolve(this.argument(line, 0), line);
          if (target === null) {
            return true;
          }

          queue.push(target);
          if (code.cut === "jump" && !code.conditional) {
            break;
          }
        } else if (code.cut === "ret" || code.cut === "fin") {
          if (!code.conditional) {
            break;
          }
        } else if (code.cut !== "loop_start" && code.cut !== "loop_end" && code.cut !== "wait") {
          return true;
        }
      }
    }
    return false;
  }

  argument(line: number, index: number): string {
    const range = this.owner.code(line).args?.[index];
    return range ? this.owner.lines[line - 1]!.slice(range[0], range[1]) : "";
  }

  /**
   * Resolves a jump target to its label line, like pysar_core's _find
   * (sequence/mml/reading.py).
   */
  resolve(name: string, from: number): number | null {
    if (!this.labels) {
      const stored = new Map<string, number>();
      const local = new Map<string, Map<string, number>>();
      const scopes: string[] = [];
      let scope = "";
      for (let line = 1; line <= this.owner.lines.length; line++) {
        const code = this.owner.code(line);
        if (code.kind === "label") {
          const forced = /^\s*::/.test(this.owner.lines[line - 1]!);
          if (forced || !code.name!.startsWith("_")) {
            stored.set(code.name!, line);
            scope = code.name!;
          } else {
            const scoped = local.get(code.name!) ?? new Map<string, number>();
            scoped.set(scope, line);
            local.set(code.name!, scoped);
          }
        }
        scopes[line] = scope;
      }
      this.labels = { stored, local, scopes };
    }
    const { stored, local, scopes } = this.labels;
    if (name.startsWith("::")) {
      return stored.get(name.slice(2)) ?? null;
    }

    if (name.startsWith("_") && local.has(name)) {
      const scoped = local.get(name)!;
      return scoped.get(scopes[from] ?? "") ?? (scoped.size === 1 ? [...scoped.values()][0]! : null);
    }
    return stored.get(name) ?? null;
  }
}
