import { type DropNode, type DropTarget, type FilePoint, type Fit, fit, takesName } from "./fileDropModel";

interface DragPosition {
  node: DropNode | null;
  point: FilePoint;
  types: readonly string[] | null;
}

const samePoint = (a: FilePoint | null, b: FilePoint | null) => a === b || (!!a && !!b && a.x === b.x && a.y === b.y);

/**
 * The router that follows file drags over the page and sends each drop to its
 * target. The page has one. useFileDrop creates it on first use.
 */
export class FileDropRouter {
  private readonly schedule: (flush: () => void) => void;
  private readonly targets = new Map<DropNode, DropTarget>();
  private readonly elements = new Map<DropTarget, DropNode>();
  private readonly drops = new Map<string, { target: DropTarget; point: FilePoint }>();
  private dropCount = 0;

  // active is the target that the drag is over now. The shown fields hold
  // what flush() last told the targets.
  private active: DropTarget | null = null;
  private point: FilePoint | null = null;
  private certain = false;
  private shown: DropTarget | null = null;
  private shownPoint: FilePoint | null = null;
  private shownCertain = false;
  private flushing = false;

  // Count nested drag entries until the drag leaves the window.
  private depth = 0;

  // How many drags have started. The host's file names count only for the
  // latest drag.
  private drags = 0;
  private names: readonly string[] | null = null;

  // The latest dragover. It's aimed again when the host's names arrive.
  private last: DragPosition | null = null;

  // Whether files were dragged over the page where no target takes them, at
  // the last flush.
  private loose = false;
  private readonly looseListeners = new Set<(loose: boolean) => void>();

  // The names the listeners heard of at the last flush.
  private toldNames: readonly string[] | null = null;
  private readonly nameListeners = new Set<(names: readonly string[] | null) => void>();

  /**
   * schedule has to run flush before the next paint, like
   * requestAnimationFrame does.
   */
  constructor(schedule: (flush: () => void) => void) {
    this.schedule = schedule;
  }

  /** Register target for element. Pass null when the element goes away. */
  attach(target: DropTarget, element: DropNode | null): void {
    const old = this.elements.get(target);
    if (old === element) {
      return;
    }

    if (old) {
      this.targets.delete(old);
      this.elements.delete(target);
    }

    if (element) {
      this.targets.set(element, target);
      this.elements.set(target, element);
    } else {
      this.forget(target);
    }
  }

  /** Hide the drag from target at once, like when the target gets disabled. */
  forget(target: DropTarget): void {
    if (this.active === target) {
      this.active = null;
      this.point = null;
    }

    if (this.shown === target) {
      this.shown = null;
      this.shownPoint = null;
      target.show(null, false);
    }
  }

  /**
   * Count a dragenter. Return the drag's number for named() when the
   * dragenter starts a new drag, or null otherwise.
   */
  enter(): number | null {
    this.depth += 1;
    if (this.depth > 1) {
      return null;
    }

    this.names = null;

    return ++this.drags;
  }

  /**
   * Take the host's answer about which files a drag carries. drag is the
   * number from enter(). An answer that isn't a list of names means the host
   * doesn't know them.
   */
  named(drag: number, names: unknown): void {
    if (drag !== this.drags || this.depth === 0) {
      return;
    }

    const listed = Array.isArray(names) ? names.filter((name): name is string => typeof name === "string") : [];
    this.names = listed.length > 0 ? listed : null;
    if (this.last) {
      this.aimAt(this.last.node, this.last.point, this.last.types);
    }
  }

  /** Count a dragleave. outside means the pointer left the viewport. */
  leave(outside: boolean): void {
    this.depth = Math.max(0, this.depth - 1);
    if (this.depth === 0 || outside) {
      this.end();
    }
  }

  /**
   * Aim a dragover at point over node. types are the dragged files' MIME
   * types, as for mayTake().
   */
  move(node: DropNode | null, point: FilePoint, types: readonly string[] | null): void {
    this.last = { node, point, types };
    this.aimAt(node, point, types);
  }

  /** End the drag without a drop here. Cheap to call while there's no drag. */
  end(): void {
    if (this.depth === 0 && !this.active && !this.shown && !this.last) {
      return;
    }

    this.depth = 0;
    this.names = null;
    this.last = null;
    this.active = null;
    this.point = null;
    this.certain = false;
    this.request();
  }

  /**
   * Find the target of a drop at point over node. Return the ID to put on the
   * event as DROP_TARGET, or null when no target takes any of the names.
   */
  drop(node: DropNode | null, point: FilePoint, names: readonly string[]): string | null {
    const takesAny = (candidate: DropTarget): Fit =>
      names.some(name => takesName(name, candidate.extensions)) ? "sure" : null;
    const target = this.aim(node, takesAny)?.target;
    this.end();
    this.flush();
    if (!target) {
      return null;
    }

    const id = String(++this.dropCount);
    this.drops.set(id, { target, point });

    return id;
  }

  /**
   * Hand the paths that gui_lib sent for a drop to the drop's target. The
   * target gets the paths with its extensions, in drop order. The other paths
   * come as others.
   */
  resolve(id: unknown, paths: unknown): void {
    if (typeof id !== "string") {
      return;
    }

    const drop = this.drops.get(id);
    if (!drop) {
      return;
    }

    this.drops.delete(id);
    const listed = Array.isArray(paths) ? paths.filter((path): path is string => typeof path === "string") : [];
    const taken = listed.filter(path => takesName(path, drop.target.extensions));
    const others = listed.filter(path => !takesName(path, drop.target.extensions));
    if (taken.length > 0) {
      drop.target.onDrop(taken, drop.point, others);
    }
  }

  /** Bring the targets up to date with the drag. */
  flush(): void {
    this.flushing = false;
    const { active, point, certain } = this;
    if (this.shown && this.shown !== active) {
      this.shown.show(null, false);
    }

    const changed = active !== this.shown || !samePoint(point, this.shownPoint) || certain !== this.shownCertain;
    if (active && changed) {
      active.show(point, certain);
    }

    this.shown = active;
    this.shownPoint = point;
    this.shownCertain = certain;
    if (this.names !== this.toldNames) {
      this.toldNames = this.names;
      for (const listener of this.nameListeners) {
        listener(this.names);
      }
    }

    const loose = !active && this.last !== null;
    if (loose === this.loose) {
      return;
    }

    this.loose = loose;
    for (const listener of this.looseListeners) {
      listener(loose);
    }
  }

  /**
   * Report now and on every change whether files are over the page outside an
   * accepting target. Dropping those files opens them as archives. Return the
   * function that unsubscribes the listener.
   */
  watchLoose(listener: (loose: boolean) => void): () => void {
    this.looseListeners.add(listener);
    listener(this.loose);

    return () => {
      this.looseListeners.delete(listener);
    };
  }

  /**
   * Report dragged file names now and on every change. Null means the names
   * are unknown or no drag is active. Return the function that unsubscribes
   * the listener.
   */
  watchNames(listener: (names: readonly string[] | null) => void): () => void {
    this.nameListeners.add(listener);
    listener(this.toldNames);

    return () => {
      this.nameListeners.delete(listener);
    };
  }

  private aimAt(node: DropNode | null, point: FilePoint, types: readonly string[] | null): void {
    const names = this.names;
    const aimed = this.aim(node, target => fit(names, types, target.extensions));
    this.active = aimed?.target ?? null;
    this.point = aimed ? point : null;
    this.certain = aimed?.fit === "sure";
    this.request();
  }

  private request(): void {
    if (this.flushing) {
      return;
    }

    this.flushing = true;
    this.schedule(() => this.flush());
  }

  /** Find the innermost enabled target accepting the drag, or return null. */
  private aim(node: DropNode | null, judge: (target: DropTarget) => Fit): { target: DropTarget; fit: Fit } | null {
    for (let at = node; at; at = at.parentElement) {
      const target = this.targets.get(at);
      const fitted = target && !target.disabled ? judge(target) : null;
      if (target && fitted) {
        return { target, fit: fitted };
      }
    }

    return null;
  }
}
