import { useEffect, useRef } from "react";
import type { SidebarSide } from "./useSidebarWidths";
import styles from "./Sidebar.module.css";

export interface SidebarResizeProps {
  width: number;
  min: number;
  max: number;
  onResize(width: number): void;
  onReset(): void;
  onResizeActiveChange(active: boolean): void;
}

interface SidebarResizeHandleProps extends SidebarResizeProps {
  className?: string;
  side: SidebarSide;
  panelId: string;
  title: string;
}

export function SidebarResizeHandle({ className, side, panelId, title, width, min, max, onResize, onReset, onResizeActiveChange }: SidebarResizeHandleProps) {
  const drag = useRef<{ pointer: number; x: number; width: number } | null>(null);
  const direction = side === "left" ? 1 : -1;

  useEffect(() => () => onResizeActiveChange(false), [onResizeActiveChange]);

  function endDrag() {
    drag.current = null;
    onResizeActiveChange(false);
  }

  return (
    <div
      className={className ?? styles.resizeHandle}
      role="separator"
      aria-label={`Resize ${title.toLowerCase()} sidebar`}
      aria-orientation="vertical"
      aria-controls={panelId}
      aria-valuemin={min}
      aria-valuemax={Math.round(max)}
      aria-valuenow={Math.round(width)}
      aria-valuetext={`${Math.round(width)} pixels wide`}
      tabIndex={0}
      title="Drag or use arrow keys to resize. Double-click or press Enter to reset."
      onPointerDown={(event) => {
        if (event.button !== 0 || !event.isPrimary) return;
        event.preventDefault();
        event.currentTarget.focus();
        event.currentTarget.setPointerCapture(event.pointerId);
        drag.current = { pointer: event.pointerId, x: event.clientX, width };
        onResizeActiveChange(true);
      }}
      onPointerMove={(event) => {
        const start = drag.current;
        if (start && start.pointer === event.pointerId) onResize(start.width + (event.clientX - start.x) * direction);
      }}
      onPointerUp={(event) => {
        const start = drag.current;
        if (!start || start.pointer !== event.pointerId) return;
        // Fast drags coalesce pointer moves. Commit the release position too.
        onResize(start.width + (event.clientX - start.x) * direction);
        endDrag();
        event.currentTarget.releasePointerCapture(event.pointerId);
      }}
      onPointerCancel={() => {
        if (drag.current) onResize(drag.current.width);
        endDrag();
      }}
      onLostPointerCapture={endDrag}
      onDoubleClick={onReset}
      onKeyDown={(event) => {
        if (event.key === "Escape" && drag.current) {
          const start = drag.current;
          onResize(start.width);
          endDrag();
          event.currentTarget.releasePointerCapture(start.pointer);
        } else if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
          onResize(width + (event.key === "ArrowRight" ? 1 : -1) * direction * (event.shiftKey ? 32 : 8));
        } else if (event.key === "Home") {
          onResize(min);
        } else if (event.key === "End") {
          onResize(max);
        } else if (event.key === "Enter") {
          onReset();
        } else {
          return;
        }
        event.preventDefault();
        event.stopPropagation();
      }}
    />
  );
}
