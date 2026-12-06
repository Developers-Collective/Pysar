import {
  type HTMLAttributes,
  type KeyboardEvent,
  type PointerEvent,
  type ReactElement,
  type RefObject,
  useEffect,
  useRef,
} from "react";
import { RESIZE_HINT, widthText } from "../shellWords";
import styles from "./Sidebar.module.css";
import { draggedWidth, type SidebarDrag, steppedWidth } from "./sidebarModel";
import type { SidebarSide } from "./sidebarWidthModel";

/** Width in CSS px and callbacks owned by the workspace layout. */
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

  /** The handle's accessible name, like "Resize details sidebar". */
  label: string;
}

/** Keyboard and pointer divider for either side of the workspace. */
export function SidebarResizeHandle(props: SidebarResizeHandleProps): ReactElement {
  const { className, panelId, label, width, min, max } = props;
  const handlers = useSidebarResize(props);

  return (
    <div
      className={className ?? styles.resizeHandle}
      role="separator"
      aria-label={label}
      aria-orientation="vertical"
      aria-controls={panelId}
      aria-valuemin={min}
      aria-valuemax={Math.round(max)}
      aria-valuenow={Math.round(width)}
      aria-valuetext={widthText(width)}
      tabIndex={0}
      title={RESIZE_HINT}
      {...handlers}
    />
  );
}

function useSidebarResize(props: SidebarResizeHandleProps): HTMLAttributes<HTMLDivElement> {
  const { side, width, onResize, onReset, onResizeActiveChange } = props;

  // Pointer moves use the gesture's starting width even after React renders
  // the intermediate widths. The pointer ID rejects unrelated touches.
  const drag = useRef<SidebarDrag | null>(null);

  // Hiding the sidebar can unmount the divider during a drag. Release the
  // workspace's resize styling even when there is no pointer-up event.
  useEffect(() => {
    return () => onResizeActiveChange(false);
  }, [onResizeActiveChange]);

  function endDrag(): void {
    drag.current = null;
    onResizeActiveChange(false);
  }

  function onPointerDown(event: PointerEvent<HTMLDivElement>): void {
    if (event.button !== 0 || !event.isPrimary) {
      return;
    }

    event.preventDefault();
    event.currentTarget.focus();
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { pointer: event.pointerId, x: event.clientX, width };
    onResizeActiveChange(true);
  }

  function onPointerMove(event: PointerEvent<HTMLDivElement>): void {
    const start = drag.current;
    if (start && start.pointer === event.pointerId) {
      onResize(draggedWidth(start, event.clientX, side));
    }
  }

  function onPointerUp(event: PointerEvent<HTMLDivElement>): void {
    const start = drag.current;
    if (!start || start.pointer !== event.pointerId) {
      return;
    }

    // Fast drags coalesce pointer moves. Commit the release position too.
    onResize(draggedWidth(start, event.clientX, side));
    endDrag();
    event.currentTarget.releasePointerCapture(event.pointerId);
  }

  function onPointerCancel(): void {
    if (drag.current) {
      onResize(drag.current.width);
    }

    endDrag();
  }

  return {
    onPointerDown,
    onPointerMove,
    onPointerUp,
    onPointerCancel,
    onLostPointerCapture: endDrag,
    onDoubleClick: onReset,
    onKeyDown: event => resizeKey(event, props, drag, endDrag),
  };
}

function resizeKey(
  event: KeyboardEvent<HTMLDivElement>,
  props: SidebarResizeHandleProps,
  drag: RefObject<SidebarDrag | null>,
  endDrag: () => void,
): void {
  const { side, width, min, max, onResize, onReset } = props;

  if (event.key === "Escape" && drag.current) {
    const start = drag.current;
    onResize(start.width);
    endDrag();
    event.currentTarget.releasePointerCapture(start.pointer);
  } else if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
    onResize(steppedWidth(width, event.key, event.shiftKey, side));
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
}
