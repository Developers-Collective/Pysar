import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { on } from "../hostBridge";
import { DRAGGED_FILES, DROP_TARGET, type DropTarget, FILES_DROPPED, type FilePoint } from "./fileDropModel";
import { FileDropRouter } from "./fileDropRouter";

export type { FilePoint } from "./fileDropModel";

/** Which files an element can accept right now. */
export interface FileDropOptions {
  /**
   * Lowercase extensions with the dot, like ".wav". Drags carrying none of
   * these extensions are not accepted.
   */
  extensions: readonly string[];
  disabled?: boolean;
}

/**
 * The ref that makes an element a drop target, and the state of the drag over
 * the element.
 */
export interface FileDrop<T extends HTMLElement> {
  ref: (element: T | null) => void;

  /** Whether files that the target may accept are dragged over it. */
  over: boolean;

  /**
   * Whether the target is sure to take some of the dragged files. This is
   * false when neither the names nor the types of the files are known. The
   * target then shouldn't say what the drop will do.
   */
  certain: boolean;

  /**
   * Where the files are dragged, in client CSS px. null while nothing is
   * dragged over the target.
   */
  point: FilePoint | null;
}

/** The payload of window.filesDropped: a drop's target ID and its paths. */
interface DroppedFiles {
  target?: unknown;
  paths?: unknown;
}

function fileTypes(data: DataTransfer): string[] | null {
  const types: string[] = [];
  for (const item of data.items) {
    if (item.kind === "file") {
      types.push(item.type);
    }
  }

  return types.length > 0 ? types : null;
}

function listen(router: FileDropRouter): void {
  const files = (event: DragEvent) => (event.dataTransfer?.types.includes("Files") ? event.dataTransfer : null);
  const node = (event: Event) => (event.target instanceof Element ? event.target : null);
  const where = (event: DragEvent): FilePoint => ({ x: event.clientX, y: event.clientY });

  const entered = (event: DragEvent): void => {
    const drag = router.enter();
    if (drag !== null && files(event)) {
      askNames(router, drag);
    }
  };

  const left = (event: DragEvent): void => {
    const { clientX: x, clientY: y } = event;
    const outside = x <= 0 || y <= 0 || x >= window.innerWidth || y >= window.innerHeight;
    router.leave(outside);
  };

  const moved = (event: DragEvent): void => {
    const data = files(event);
    if (data) {
      router.move(node(event), where(event), fileTypes(data));
    }
  };

  const dropped = (event: DragEvent): void => {
    const data = files(event);
    if (!data) {
      return;
    }

    const names = Array.from(data.files, file => file.name);
    const id = router.drop(node(event), where(event), names);

    // pywebview sends the event's own properties along to gui_lib.
    if (id) {
      Object.assign(event, { [DROP_TARGET]: id });
    }
  };

  // Window capture runs before pywebview's document drop listener.
  const capture = { capture: true };
  window.addEventListener("dragenter", entered, capture);
  window.addEventListener("dragleave", left, capture);
  window.addEventListener("dragover", moved, capture);
  window.addEventListener("drop", dropped, capture);
  window.addEventListener("dragend", () => router.end(), capture);

  // A system drag holds the pointer, so a pointer event means it ended.
  window.addEventListener("pointermove", () => router.end(), { capture: true, passive: true });
  on<DroppedFiles | undefined>(FILES_DROPPED, payload => {
    router.resolve(payload?.target, payload?.paths);
  });
}

function askNames(router: FileDropRouter, drag: number): void {
  window.pywebview?.api?.call(DRAGGED_FILES).then(
    answer => router.named(drag, "value" in answer ? answer.value : null),
    () => {},
  );
}

// One router and one listener set live until this page closes.
let pageRouter: FileDropRouter | null = null;

function router(): FileDropRouter {
  if (!pageRouter) {
    pageRouter = new FileDropRouter(flush => requestAnimationFrame(flush));
    listen(pageRouter);
  }

  return pageRouter;
}

/**
 * Make an element accept dropped files with the given extensions.
 *
 * When matching files are dropped on the element, onDrop receives their
 * absolute paths in drop order. Other files from the same drop arrive in
 * others, and Pysar does not open them on its own.
 *
 * Drop targets can be nested. The innermost target under the pointer that
 * accepts the dropped files handles the drop.
 *
 * A drop with no matching file passes to the next enclosing target. If no
 * target accepts the drop, Pysar opens the files as archives.
 */
export function useFileDrop<T extends HTMLElement>(
  onDrop: (paths: string[], point: FilePoint, others: string[]) => void,
  options: FileDropOptions,
): FileDrop<T> {
  const [shown, setShown] = useState<{ point: FilePoint; certain: boolean } | null>(null);

  // The router knows the target by this object. Keep the same object while
  // the callbacks and extensions change.
  const target = useRef<DropTarget | null>(null);
  target.current ??= {
    extensions: options.extensions,
    disabled: Boolean(options.disabled),
    onDrop,
    show: (point, certain) => setShown(point ? { point, certain } : null),
  };

  // Update before paint so the next drag sees this render's options. Disabling
  // a target also hides its indicator immediately.
  useLayoutEffect(() => {
    const current = target.current!;
    current.extensions = options.extensions;
    current.onDrop = onDrop;
    const disabled = Boolean(options.disabled);
    if (disabled === current.disabled) {
      return;
    }

    current.disabled = disabled;
    if (disabled) {
      router().forget(current);
    }
  });

  // React calls the ref with null on detach so the router releases it.
  const ref = useCallback((element: T | null) => router().attach(target.current!, element), []);

  return { ref, over: shown !== null, certain: shown?.certain ?? false, point: shown?.point ?? null };
}

/**
 * Return whether files are dragged over the page where no target takes them.
 * A drop there opens the files as archives.
 */
export function useLooseFileDrag(): boolean {
  const [loose, setLoose] = useState(false);

  // The router lives for the page. Each mount owns only its subscription.
  useLayoutEffect(() => router().watchLoose(setLoose), []);

  return loose;
}

/**
 * Return the names of the files dragged over the page. The names are null
 * while the host doesn't know them, as on Windows before the drop.
 */
export function useDraggedFileNames(): readonly string[] | null {
  const [names, setNames] = useState<readonly string[] | null>(null);

  // The host sends the names outside React's renders. Stop on unmount.
  useLayoutEffect(() => router().watchNames(setNames), []);

  return names;
}
