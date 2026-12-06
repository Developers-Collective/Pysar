import { type PointerEvent as ReactPointerEvent } from "react";
import type { SoundDragPoint } from "../../../shared/pasting";
import { flyGhost, ghostTransform, returnGhost } from "./DragGhost";
import { completeSoundDrag } from "./dragCompletion";
import { measureDropScene, middleOf, tabMiddle } from "./dropPlaces";
import {
  aimAt,
  type DropAim,
  type DropScene,
  type DropStatus,
  dragPreview,
  dropStatus,
  dropTab,
  highlightOf,
  NO_HIGHLIGHT,
  setDropHighlight,
} from "./dropTarget";
import { SpringLoad } from "./dropTimers";
import { NativeSoundDrag } from "./NativeSoundDrag";
import { requestPaste } from "./pasteRequests";
import { accentKind } from "./pasteWords";
import { DRAG_THRESHOLD, NOWHERE, outOfWindow } from "./soundDragModel";
import type { Drag, Press, SoundDragSource, SoundDragTab, SoundDragView } from "./soundDragTypes";

/**
 * The sound drag of one window, from the press on a row to the drop or the
 * handoff to the system.
 */
export class SoundDrag {
  readonly native = new NativeSoundDrag(this);

  private tabs: readonly SoundDragTab[] = [];

  private activeId: string | null = null;

  private selectTab: (id: string) => void = () => {};

  private pressed: Press | null = null;

  drag: Drag | null = null;

  view: SoundDragView | null = null;

  private readonly listeners = new Set<() => void>();

  ghost: HTMLElement | null = null;

  frame = 0;

  // Measured lazily, reset on layout changes.
  private scene: DropScene | null = null;

  readonly spring = new SpringLoad(id => this.selectTab(id));

  private keys = 0;

  // Finishes the previous drag's ghost animation early if a new drag starts.
  landing: (() => void) | null = null;

  /** For useSyncExternalStore. */
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  snapshot = () => this.view;

  /** Ref callback for the ghost element (SoundDragGhost). */
  attach = (element: HTMLDivElement | null) => {
    this.ghost = element;
    this.place();
  };

  /** Called on every render with the current tabs. */
  update(tabs: readonly SoundDragTab[], activeId: string | null, select: (id: string) => void) {
    const moved = tabs !== this.tabs || activeId !== this.activeId;
    this.tabs = tabs;
    this.activeId = activeId;
    this.selectTab = select;
    if (!moved) {
      return;
    }

    // A tab may have opened under the drag, so its list can be a target now.
    this.scene = null;
    if (this.drag) {
      this.aimNow(this.drag);
    }
  }

  /**
   * Call on pointerdown on a list row. The press becomes a drag once the
   * pointer moves DRAG_THRESHOLD pixels. A release before that is a click.
   */
  press = (event: ReactPointerEvent | PointerEvent, source: SoundDragSource) => {
    if (event.button !== 0 || !event.isPrimary || this.drag) {
      return;
    }

    this.unlisten();
    this.pressed = { pointerId: event.pointerId, x: event.clientX, y: event.clientY, source };
    window.addEventListener("pointermove", this.onMove, true);
    window.addEventListener("pointerup", this.onUp, true);
    window.addEventListener("pointercancel", this.onCancel, true);
    window.addEventListener("blur", this.onBlur);
  };

  /** Cancels the drag (the ghost flies home) or forgets a pending press. */
  cancel() {
    if (this.drag) {
      this.end(false);
    } else {
      this.forgetPress();
    }
  }

  private onMove = (event: PointerEvent) => {
    const drag = this.drag;
    if (drag) {
      if (event.pointerId !== drag.pointerId || drag.out?.native) {
        return;
      }

      // A mouse move with no button down means we missed the release. Pen and
      // touch may not report buttons, so only trust this for mice.
      if (event.pointerType === "mouse" && typeof event.buttons === "number" && !(event.buttons & 1)) {
        this.onUp(event);
      } else {
        this.move(drag, event.clientX, event.clientY);
      }
      return;
    }
    const pressed = this.pressed;
    if (!pressed || event.pointerId !== pressed.pointerId) {
      return;
    }

    // Missed release.
    if (!(event.buttons & 1)) {
      this.forgetPress();
      return;
    }
    if (Math.hypot(event.clientX - pressed.x, event.clientY - pressed.y) >= DRAG_THRESHOLD) {
      this.start(pressed, event);
    }
  };

  private onUp = (event: PointerEvent) => {
    const drag = this.drag;
    if (drag) {
      if (event.pointerId !== drag.pointerId || drag.out?.native) {
        return;
      }

      // The release point can differ from the last move.
      this.move(drag, event.clientX, event.clientY);
      this.end(true);
      return;
    }
    const pressed = this.pressed;
    if (!pressed || event.pointerId !== pressed.pointerId) {
      return;
    }

    this.forgetPress();
    pressed.source.onClick?.();
  };

  // A pending system drag takes the pointer and may take the focus. The system
  // drag then ends the drag itself, so pointercancel and blur don't cancel it.
  private onCancel = (event: PointerEvent) => {
    if (event.pointerId === (this.drag ?? this.pressed)?.pointerId && !this.drag?.out?.pending) {
      this.cancel();
    }
  };

  private onBlur = () => {
    if (!this.drag?.out?.pending) {
      this.cancel();
    }
  };

  // Capture lost without a release. A normal release ends the drag before this
  // fires.
  private onLost = (event: PointerEvent) => {
    if (this.drag && event.pointerId === this.drag.pointerId && !this.drag.out?.pending) {
      this.end(false);
    }
  };

  // Capture phase so Escape cancels the drag before the focused element sees
  // it.
  private onKey = (event: KeyboardEvent) => {
    if (event.key !== "Escape" || !this.drag || this.drag.out?.pending) {
      return;
    }

    event.preventDefault();
    event.stopPropagation();
    this.end(false);
  };

  private onLayout = () => {
    this.scene = null;
  };

  private forgetPress() {
    this.pressed = null;
    this.unlisten();
  }

  unlisten() {
    window.removeEventListener("pointermove", this.onMove, true);
    window.removeEventListener("pointerup", this.onUp, true);
    window.removeEventListener("pointercancel", this.onCancel, true);
    window.removeEventListener("blur", this.onBlur);
    window.removeEventListener("keydown", this.onKey, true);
    window.removeEventListener("resize", this.onLayout);
    window.removeEventListener("scroll", this.onLayout, true);
    document.body.removeEventListener("lostpointercapture", this.onLost);
  }

  private start(pressed: Press, event: PointerEvent) {
    this.landing?.();
    this.pressed = null;
    const sounds = pressed.source.sounds();
    if (!sounds.length) {
      this.unlisten();
      return;
    }
    const { sourceId } = pressed.source;
    const home = this.tabs.find(tab => tab.id === sourceId);
    const platform = home?.platform ?? "";
    const transfer = { sourceId, sounds };
    const drag: Drag = {
      pointerId: event.pointerId,
      transfer,
      preview: dragPreview(transfer),
      platform,
      family: home?.family,
      home: {
        x: pressed.x,
        y: pressed.y,
      },
      x: event.clientX,
      y: event.clientY,
      outside: false,
      aim: null,
      told: false,
      out: null,
    };
    this.drag = drag;

    // Capture on body so moves and the release arrive even outside the window.
    // Capturing a pointer that's already gone throws. Its next move or release
    // ends the drag then.
    try {
      document.body.setPointerCapture(event.pointerId);
    } catch {
      /* pointer gone */
    }
    document.body.addEventListener("lostpointercapture", this.onLost);
    window.addEventListener("keydown", this.onKey, true);
    window.addEventListener("resize", this.onLayout);
    window.addEventListener("scroll", this.onLayout, true);
    this.scene = null;
    this.view = { key: ++this.keys, sounds, platform, status: NOWHERE, outside: false, native: false };
    this.changed();
    this.move(drag, event.clientX, event.clientY);
  }

  move(drag: Drag, x: number, y: number) {
    drag.x = x;
    drag.y = y;
    const outside = outOfWindow(x, y);
    if (outside) {
      this.native.tellOutside(drag, { x, y });
    } else if (drag.outside) {
      this.native.tellBack(drag);
    }
    drag.outside = outside;
    if (outside && !drag.out) {
      drag.out = this.native.handOff(drag);
    }
    this.aimNow(drag);
    if (!this.frame) {
      this.frame = requestAnimationFrame(() => {
        this.frame = 0;
        this.place();
      });
    }
  }

  private place() {
    if (this.ghost && this.drag) {
      this.ghost.style.transform = ghostTransform(this.drag.x, this.drag.y);
    }
  }

  /**
   * Updates the drop aim, highlight and spring-load from the pointer position.
   * Outside the window there's no aim here. The window underneath handles it.
   */
  aimNow(drag: Drag) {
    const { sourceId } = drag.transfer;
    let aim: DropAim | null = null;
    if (!drag.outside) {
      this.scene ??= measureDropScene(this.activeId);
      aim = aimAt(this.scene, drag.x, drag.y, sourceId);
    }
    this.spring.hover(aim?.via === "tab" ? aim.id : null, this.activeId);
    const tab = aim ? this.tabs.find(each => each.id === aim.id) : undefined;
    const target = tab ? dropTab(tab) : null;
    const status = dropStatus(target, sourceId, drag.platform, drag.family);
    drag.aim = status.kind === "none" ? null : aim;
    setDropHighlight(
      drag.outside
        ? { ...NO_HIGHLIGHT, dragging: true, from: sourceId }
        : highlightOf(aim, target, sourceId, drag.platform, {
            from: sourceId,
            panel: this.scene?.panel ?? null,
            spring: this.spring.pending,
            accent: accentKind(drag.preview.sounds),
            family: drag.family,
          }),
    );
    const cursor = drag.aim ? "copy" : "hold";
    if (document.documentElement.dataset.soundDrag !== cursor) {
      document.documentElement.dataset.soundDrag = cursor;
    }
    this.show({ status, outside: drag.outside });
  }

  show(next: { status: DropStatus; outside: boolean }) {
    const view = this.view;
    if (!view) {
      return;
    }

    const native = Boolean(this.drag?.out?.native);
    if (
      view.outside === next.outside &&
      view.native === native &&
      view.status.kind === next.status.kind &&
      view.status.label === next.status.label
    ) {
      return;
    }

    this.view = { ...view, ...next, native };
    this.changed();
  }

  private changed() {
    for (const listener of this.listeners) {
      listener();
    }
  }

  /**
   * Ends the drag with a drop when commit is true, else cancels it. Pass gone
   * when another app took the drag and the ghost has nothing left to show.
   */
  end(commit: boolean, gone = false) {
    return completeSoundDrag(this, commit, gone);
  }

  /**
   * Lands a drop on a tab or a list. The ghost flies in, then the paste sheet
   * opens.
   */
  land(drag: Drag, aim: DropAim) {
    const key = this.view?.key ?? -1;
    const to = aim.via === "tab" ? tabMiddle(aim.id) : this.scene?.panel ? middleOf(this.scene.panel) : null;
    let done = false;
    const paste = () => {
      if (done) {
        return;
      }

      done = true;
      this.finish(key);
      requestPaste(drag.transfer, aim.id);
    };
    this.landing = paste;
    if (this.ghost && to) {
      flyGhost(this.ghost, { x: drag.x, y: drag.y }, to, paste);
    } else {
      paste();
    }
  }

  /**
   * Sends the ghost back to where the drag started. That happens when the drag
   * was cancelled or ended over no target.
   */
  goBack(drag: Drag, from: SoundDragPoint) {
    const key = this.view?.key ?? -1;
    this.landing = () => this.finish(key);
    this.show({ status: this.view?.status ?? NOWHERE, outside: false });
    if (this.ghost) {
      returnGhost(this.ghost, from, drag.home, () => this.finish(key));
    } else {
      this.finish(key);
    }
  }

  /** Clears the view once the ghost of drag `key` is done. */
  finish(key: number) {
    if (this.view?.key !== key) {
      return;
    }

    this.landing = null;
    this.view = null;
    this.changed();
  }
}
