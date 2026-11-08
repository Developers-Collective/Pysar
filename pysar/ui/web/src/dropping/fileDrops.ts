// Files dropped from the Finder, Explorer or a file manager onto part of the page.
//
// Targets register with useFileDrop. One set of window listeners follows the drag and shows
// it to the innermost target under the pointer that takes it. The targets hear about it at most
// once per frame.
//
// Only the native side knows the absolute paths. pywebview attaches them to the DOM drop event
// it sends to gui_lib. A target's drop names the target in that event (DROP_TARGET) and gui_lib
// answers with window.filesDropped instead of opening the files as archives. Drops no target
// takes still open archives.
//
// Browsers hide file names until the drop. As files are dragged in the page asks gui_lib for
// their names once (window.draggedFiles). The macOS and Linux shells read them from the native
// drag. Windows can't, and gui_lib answers null there. Without names only MIME types hint at the
// files, and most sound formats have none. Such a drag counts as one a target takes unless every
// file's type rules it out, and the target hears that it isn't certain. The drop itself always
// goes by the names.
import { useCallback, useLayoutEffect, useRef, useState } from "react";

export interface FilePoint { x: number; y: number }

export interface FileDropOptions {
  /** Lowercase extensions with the dot, like ".wav". Drags carrying none of them aren't taken. */
  extensions: readonly string[];
  disabled?: boolean;
}

export interface FileDrop<T extends HTMLElement> {
  ref: (element: T | null) => void;
  /** Whether files the target takes are dragged over it */
  over: boolean;
  /** Whether the target surely takes some of them. False while it only may, when neither the
      files' names nor their types are known. A target then shouldn't name what the drop does. */
  certain: boolean;
  /** Where they're dragged, in client coordinates. null while nothing is dragged over. */
  point: FilePoint | null;
}

/** The drop event's property that gui_lib reads. Keep in sync with DROP_TARGET in
    gui_lib/platforms/pywebview_backend.py. */
export const DROP_TARGET = "guiDropTarget";
/** gui_lib's answer to a drop a target took */
export const FILES_DROPPED = "window.filesDropped";
/** gui_lib's method for the names of the files being dragged in */
export const DRAGGED_FILES = "window.draggedFiles";

// Types the systems give files with these extensions. Formats they don't know get none.
const MIME_TYPES: Readonly<Record<string, readonly string[]>> = {
  ".wav": ["audio/wav", "audio/x-wav", "audio/wave", "audio/vnd.wave"],
  ".aif": ["audio/aiff", "audio/x-aiff"],
  ".aiff": ["audio/aiff", "audio/x-aiff"],
  ".mid": ["audio/midi", "audio/x-midi", "audio/mid"],
  ".midi": ["audio/midi", "audio/x-midi", "audio/mid"],
  ".sf2": ["audio/x-soundfont", "audio/x-sf2", "application/x-soundfont"],
  ".dls": ["audio/dls", "audio/x-dls"],
  ".flac": ["audio/flac", "audio/x-flac"],
  ".ogg": ["audio/ogg", "application/ogg"],
  ".mp3": ["audio/mpeg", "audio/mp3"],
};
const UNTYPED = new Set(["", "application/octet-stream"]);

/** Whether a file name or path ends in one of the extensions */
export function takesName(name: string, extensions: readonly string[]): boolean {
  const lower = name.toLowerCase();
  return extensions.some((extension) => lower.endsWith(extension));
}

/** Whether a drag may carry files with the extensions. types are the dragged files' MIME
    types, or null when the browser hides them. */
export function mayTake(types: readonly string[] | null, extensions: readonly string[]): boolean {
  if (extensions.length === 0) return false;
  if (!types || types.length === 0) return true;
  return types.some((type) => UNTYPED.has(type) || extensions.some((extension) => MIME_TYPES[extension]?.includes(type)));
}

/** How a target takes a drag: "sure", "maybe" for files that may be ones it takes, or null */
export type Fit = "sure" | "maybe" | null;

/** How a drag fits a target's extensions. names are the dragged files' names, or null when the
    host doesn't know them. types as for mayTake. */
export function fit(names: readonly string[] | null, types: readonly string[] | null,
  extensions: readonly string[]): Fit {
  if (names) return names.some((name) => takesName(name, extensions)) ? "sure" : null;
  if (!mayTake(types, extensions)) return null;
  return types?.some((type) => extensions.some((extension) => MIME_TYPES[extension]?.includes(type))) ? "sure" : "maybe";
}

/** A registered target. useFileDrop keeps its fields current. */
export interface DropTarget {
  extensions: readonly string[];
  disabled: boolean;
  onDrop: (paths: string[], point: FilePoint) => void;
  /** Shows the drag at point, or that it left with null. certain as in FileDrop. */
  show: (point: FilePoint | null, certain: boolean) => void;
}

/** The part of an element the router walks */
export interface DropNode { readonly parentElement: DropNode | null }

const samePoint = (a: FilePoint | null, b: FilePoint | null) => a === b || (!!a && !!b && a.x === b.x && a.y === b.y);

/** Follows file drags over the page and routes drops to targets. The page has one (useFileDrop). */
export class FileDropRouter {
  private readonly schedule: (flush: () => void) => void;
  private readonly targets = new Map<DropNode, DropTarget>();
  private readonly elements = new Map<DropTarget, DropNode>();
  private readonly drops = new Map<string, { target: DropTarget; point: FilePoint }>();
  private dropCount = 0;
  private active: DropTarget | null = null;
  private point: FilePoint | null = null;
  private certain = false;
  private shown: DropTarget | null = null;
  private shownPoint: FilePoint | null = null;
  private shownCertain = false;
  private flushing = false;
  // dragenter minus dragleave, back to 0 once the drag leaves the window
  private depth = 0;
  // Drags so far. The host's names count for the latest only.
  private drags = 0;
  private names: readonly string[] | null = null;
  // The latest dragover, aimed again once the names come
  private last: { node: DropNode | null; point: FilePoint; types: readonly string[] | null } | null = null;

  /** schedule runs flush before the next paint. */
  constructor(schedule: (flush: () => void) => void) {
    this.schedule = schedule;
  }

  /** Puts target on element, or takes it off the page with null. */
  attach(target: DropTarget, element: DropNode | null) {
    const old = this.elements.get(target);
    if (old === element) return;
    if (old) {
      this.targets.delete(old);
      this.elements.delete(target);
    }
    if (element) {
      this.targets.set(element, target);
      this.elements.set(target, element);
    }
    else this.forget(target);
  }

  /** Hides the drag from target right away, e.g. once it's disabled. */
  forget(target: DropTarget) {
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

  /** dragenter. Returns the drag's number when a new drag starts, for named(). */
  enter(): number | null {
    this.depth += 1;
    if (this.depth > 1) return null;
    this.names = null;
    return ++this.drags;
  }

  /** The host's answer to which files the drag numbered drag carries. Anything but a list of
      names means it doesn't know. */
  named(drag: number, names: unknown) {
    if (drag !== this.drags || this.depth === 0) return;
    const listed = Array.isArray(names) ? names.filter((name): name is string => typeof name === "string") : [];
    this.names = listed.length > 0 ? listed : null;
    if (this.last) this.aimAt(this.last.node, this.last.point, this.last.types);
  }

  /** dragleave. outside means the pointer left the viewport. */
  leave(outside: boolean) {
    this.depth = Math.max(0, this.depth - 1);
    if (this.depth === 0 || outside) this.end();
  }

  /** dragover at point over node. types as for mayTake. */
  move(node: DropNode | null, point: FilePoint, types: readonly string[] | null) {
    this.last = { node, point, types };
    this.aimAt(node, point, types);
  }

  /** The drag is over without a drop here. Cheap while there's no drag. */
  end() {
    if (this.depth === 0 && !this.active && !this.shown) return;
    this.depth = 0;
    this.names = null;
    this.last = null;
    this.active = null;
    this.point = null;
    this.certain = false;
    this.request();
  }

  /** A drop at point over node. Returns the id for the event's DROP_TARGET, or null when no
      target takes any of the names. */
  drop(node: DropNode | null, point: FilePoint, names: readonly string[]): string | null {
    const target = this.aim(node, (candidate) => names.some((name) => takesName(name, candidate.extensions)) ? "sure" : null)?.target;
    this.end();
    this.flush();
    if (!target) return null;
    const id = String(++this.dropCount);
    this.drops.set(id, { target, point });
    return id;
  }

  /** gui_lib's answer to a drop. The target gets the paths it takes, in drop order. */
  resolve(id: unknown, paths: unknown) {
    const drop = typeof id === "string" ? this.drops.get(id) : undefined;
    if (!drop) return;
    this.drops.delete(id as string);
    const listed = Array.isArray(paths) ? paths.filter((path): path is string => typeof path === "string") : [];
    const taken = listed.filter((path) => takesName(path, drop.target.extensions));
    if (taken.length > 0) drop.target.onDrop(taken, drop.point);
  }

  /** Brings the targets up to date with the drag. */
  flush() {
    this.flushing = false;
    const { active, point, certain } = this;
    if (this.shown && this.shown !== active) this.shown.show(null, false);
    if (active && (active !== this.shown || !samePoint(point, this.shownPoint) || certain !== this.shownCertain)) {
      active.show(point, certain);
    }
    this.shown = active;
    this.shownPoint = point;
    this.shownCertain = certain;
  }

  private aimAt(node: DropNode | null, point: FilePoint, types: readonly string[] | null) {
    const names = this.names;
    const aimed = this.aim(node, (target) => fit(names, types, target.extensions));
    this.active = aimed?.target ?? null;
    this.point = aimed ? point : null;
    this.certain = aimed?.fit === "sure";
    this.request();
  }

  private request() {
    if (this.flushing) return;
    this.flushing = true;
    this.schedule(() => this.flush());
  }

  /** The innermost enabled target from node up that the drag fits */
  private aim(node: DropNode | null, judge: (target: DropTarget) => Fit): { target: DropTarget; fit: Fit } | null {
    for (let at = node; at; at = at.parentElement) {
      const target = this.targets.get(at);
      const fitted = target && !target.disabled ? judge(target) : null;
      if (target && fitted) return { target, fit: fitted };
    }
    return null;
  }
}

function fileTypes(data: DataTransfer): string[] | null {
  const types = Array.from(data.items, (item) => item.kind === "file" ? item.type : null)
    .filter((type): type is string => type !== null);
  return types.length > 0 ? types : null;
}

function listen(router: FileDropRouter) {
  const files = (event: DragEvent) => event.dataTransfer?.types.includes("Files") ? event.dataTransfer : null;
  const node = (event: Event) => event.target instanceof Element ? event.target : null;
  const where = (event: DragEvent): FilePoint => ({ x: event.clientX, y: event.clientY });
  // Capture on the window runs before pywebview's drop listener on the document
  const options = { capture: true };

  window.addEventListener("dragenter", (event) => {
    const drag = router.enter();
    if (drag !== null && files(event)) askNames(router, drag);
  }, options);
  window.addEventListener("dragleave", (event) => router.leave(event.clientX <= 0 || event.clientY <= 0
    || event.clientX >= window.innerWidth || event.clientY >= window.innerHeight), options);
  window.addEventListener("dragover", (event) => {
    const data = files(event);
    if (data) router.move(node(event), where(event), fileTypes(data));
  }, options);
  window.addEventListener("drop", (event) => {
    const data = files(event);
    if (!data) return;
    const id = router.drop(node(event), where(event), Array.from(data.files, (file) => file.name));
    // pywebview sends the event's own properties along
    if (id) (event as DragEvent & Record<string, unknown>)[DROP_TARGET] = id;
  }, options);
  window.addEventListener("dragend", () => router.end(), options);
  // A system drag holds the pointer, so a pointer event means it ended
  window.addEventListener("pointermove", () => router.end(), { capture: true, passive: true });
  window.addEventListener("gui:event", (event) => {
    const { detail } = event as CustomEvent<{ name?: string; payload?: { target?: unknown; paths?: unknown } }>;
    if (detail?.name === FILES_DROPPED) router.resolve(detail.payload?.target, detail.payload?.paths);
  });
}

function askNames(router: FileDropRouter, drag: number) {
  window.pywebview?.api?.call(DRAGGED_FILES)
    .then((answer) => router.named(drag, "value" in answer ? answer.value : null), () => {});
}

let pageRouter: FileDropRouter | null = null;

function router(): FileDropRouter {
  if (!pageRouter) {
    pageRouter = new FileDropRouter((flush) => requestAnimationFrame(flush));
    listen(pageRouter);
  }
  return pageRouter;
}

/** Takes files dropped onto an element. Drops it doesn't take still open archives.

    The innermost target under the pointer that takes the files wins. onDrop gets the absolute
    paths of the files with accepted extensions, in drop order. The other files of that drop
    are left alone. A drop with none of them goes to the next target out, or opens archives. */
export function useFileDrop<T extends HTMLElement>(onDrop: (paths: string[], point: FilePoint) => void,
  options: FileDropOptions): FileDrop<T> {
  const [shown, setShown] = useState<{ point: FilePoint; certain: boolean } | null>(null);
  const target = useRef<DropTarget | null>(null);
  target.current ??= {
    extensions: options.extensions, disabled: Boolean(options.disabled), onDrop,
    show: (point, certain) => setShown(point ? { point, certain } : null),
  };

  useLayoutEffect(() => {
    const current = target.current!;
    current.extensions = options.extensions;
    current.onDrop = onDrop;
    const disabled = Boolean(options.disabled);
    if (disabled === current.disabled) return;
    current.disabled = disabled;
    if (disabled) router().forget(current);
  });

  const ref = useCallback((element: T | null) => router().attach(target.current!, element), []);
  return { ref, over: shown !== null, certain: shown?.certain ?? false, point: shown?.point ?? null };
}
