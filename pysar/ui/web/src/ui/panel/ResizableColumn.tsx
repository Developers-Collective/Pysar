import { type CSSProperties, type ReactElement, type ReactNode, useLayoutEffect, useRef, useState } from "react";
import { clamp } from "../../core/common";
import { archiveCache } from "../../core/workspace/archiveCaches";
import { resizeColumnLabel } from "../shellWords";
import sidebar from "../sidebar/Sidebar.module.css";
import { SidebarResizeHandle } from "../sidebar/SidebarResizeHandle";
import styles from "./ResizableColumn.module.css";

// Width limits in px for dragging a column. A view can raise the minimum with
// the min prop. Keep MAX_WIDTH in sync with ResizableColumn.module.css.
const MIN_WIDTH = 140;
const MAX_WIDTH = 360;

const dragged = archiveCache<number>();

interface ResizableColumnProps {
  archiveId: string;

  /** The column's name, like "Banks". It also keys the dragged width. */
  title: string;

  /** The ID of the list in the column. */
  controls: string;

  /** The view's class for the column. It sets the width and the hairline. */
  className?: string;

  /** The narrowest width in px, for a list with columns beside its names. */
  min?: number;
  children: ReactNode;
}

/**
 * Render a column of an archive's view whose right edge the user can drag.
 *
 * The column has the width that className gives it until the first drag. Give
 * it as var(--column-width, fit-content) or another width. A double click on
 * the edge returns the column to that width. The archive keeps the dragged
 * width while its tab stays open.
 *
 * Set --column-edge: none on the column to hide its edge, like in a narrow
 * layout that stacks the columns.
 */
export function ResizableColumn({
  archiveId,
  title,
  controls,
  className,
  min = MIN_WIDTH,
  children,
}: ResizableColumnProps): ReactElement {
  const key = `${archiveId}:${title}`;
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(() => dragged.get(key) ?? null);
  const [shown, setShown] = useState(min);
  const [resizing, setResizing] = useState(false);

  // A drag starts from the width that the column shows. CSS sets that width
  // until the first drag.
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) {
      return;
    }

    const measure = (): void => setShown(element.offsetWidth);
    measure();

    const observer = new ResizeObserver(measure);
    observer.observe(element);

    return () => observer.disconnect();
  }, []);

  function choose(next: number | null): void {
    if (next === null) {
      dragged.delete(key);
      setWidth(null);
      return;
    }

    const clamped = Math.round(clamp(next, min, MAX_WIDTH));
    dragged.set(key, clamped);
    setWidth(clamped);
  }

  // React removes a custom property whose value is undefined. The column then
  // falls back to the width that its className gives it.
  const columnWidth = width === null ? undefined : `${width}px`;
  const style = { "--column-min": `${min}px`, "--column-width": columnWidth } as CSSProperties;
  const columnClass = className ? `${styles.column} ${className}` : styles.column;

  return (
    <div ref={ref} className={columnClass} style={style} data-resizing={resizing || undefined}>
      {children}
      <SidebarResizeHandle
        className={`${sidebar.resizeHandle} ${styles.edge}`}
        side="left"
        panelId={controls}
        label={resizeColumnLabel(title)}
        width={width ?? shown}
        min={min}
        max={MAX_WIDTH}
        onResize={choose}
        onReset={() => choose(null)}
        onResizeActiveChange={setResizing}
      />
    </div>
  );
}
