import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import type { SoundDragOutEnd } from "../../shared/dragging";
import type { SoundDragPoint, SoundTransfer, TransferSound } from "../../shared/pasting";
import { DragOut } from "../dragging/dragOut";
import { forgetSelectedSounds } from "../sounds/soundSelection";
import { flyGhost, ghostTransform, returnGhost } from "./DragGhost";
import { measureDropScene, middleOf, tabMiddle } from "./dropPlaces";
import { aimAt, dragPreview, dropStatus, dropTab, highlightOf, NO_HIGHLIGHT, setDropHighlight, SpringLoad, type DropAim, type DropScene,
  type DropStatus } from "./dropTarget";
import { requestPaste } from "./pasteRequests";
import { accentKind } from "./pasteWording";

// Dragging selected sounds out of the sound list into another archive.
//
// Dropping on another tab (or into the list of a tab that spring-loaded open) opens the
// paste sheet (requestPaste). Outside the window the host is told where the pointer is
// (desktop.moveSoundDrag) so the window underneath can show its own ghost (IncomingDrag).
// Dropping there hands the sounds over with desktop.dropSounds.
//
// The first move outside also hands the drag to the system (DragOut) for the Finder, Explorer
// or a file manager to take. The host then reports where it is and how it ended, and the
// drag carries on from those points like from the pointer's.
//
// This is a pointer drag like the tab strip's (useTabDrag), not HTML drag and drop. Native
// DnD can't leave the window consistently on every platform. The pointer is captured on
// document.body because list rows unmount as the list scrolls, and the whole list
// unmounts when another tab opens. App owns one SoundDrag per window (useSoundDrag). The
// ghost (SoundDragGhost) is positioned by writing its transform once a frame, outside React.

// Pixels a press must move before it becomes a drag instead of a click.
const DRAG_THRESHOLD = 4;
// Max rate of position updates to the host while outside the window.
const OUTSIDE_INTERVAL = 1000 / 30;
// Resend the position at least this often while the pointer is still. The receiving window
// drops a drag it hasn't heard from in a while (IncomingWatch).
const KEEPALIVE_INTERVAL = 1000;
// Host calls are chained, so one that never answers would block the drop forever.
const HOST_CALL_WAIT_MS = 5000;
const NOWHERE = dropStatus(null, null, "");

/** Resolves to `late` if `call` takes longer than HOST_CALL_WAIT_MS. */
function inTime<T>(call: Promise<T>, late: T): Promise<T> {
  let timer = 0;
  const waited = new Promise<T>(resolve => { timer = window.setTimeout(() => resolve(late), HOST_CALL_WAIT_MS); });
  return Promise.race([call, waited]).finally(() => window.clearTimeout(timer));
}

/** A tab as the drag sees it. family and readOnly decide between copy, port and refusal. */
export interface SoundDragTab {
  id: string; title: string; inner: string | null; subtitle?: string | null; qualifier?: string | null; platform: string; family?: string;
  readOnly?: boolean;
}

/** What a press on the sound list drags once it passes DRAG_THRESHOLD. */
export interface SoundDragSource {
  sourceId: string;
  /** The selected sounds in list order, read when the drag starts. */
  sounds(): TransferSound[];
  /** Released without dragging. */
  onClick?(): void;
}

/** What the ghost renders. Its position is written to the element directly, not through this. */
export interface SoundDragView {
  key: number;
  sounds: TransferSound[];
  /** Source archive platform. */
  platform: string;
  status: DropStatus;
  outside: boolean;
  /** The system draws the drag (DragOut), so the ghost hides until it ends. */
  native: boolean;
}

interface Press { pointerId: number; x: number; y: number; source: SoundDragSource }

interface Drag {
  pointerId: number;
  transfer: SoundTransfer;
  /** The truncated transfer sent with moves (dragPreview). */
  preview: SoundTransfer;
  platform: string;
  family?: string;
  /** Start point the ghost flies back to on cancel. */
  home: SoundDragPoint;
  x: number;
  y: number;
  outside: boolean;
  /** Where a drop would paste now, or null. */
  aim: DropAim | null;
  /** The host has been sent an outside position. It must be sent null when the drag returns or ends. */
  told: boolean;
  /** The system drag, from the first move outside the window */
  out: DragOut | null;
}

const outOfWindow = (x: number, y: number) => x < 0 || y < 0 || x >= innerWidth || y >= innerHeight;

export class SoundDrag {
  private tabs: readonly SoundDragTab[] = [];
  private activeId: string | null = null;
  private selectTab: (id: string) => void = () => {};
  private pressed: Press | null = null;
  private drag: Drag | null = null;
  private view: SoundDragView | null = null;
  private readonly listeners = new Set<() => void>();
  private ghost: HTMLElement | null = null;
  private frame = 0;
  // Measured lazily, reset on layout changes.
  private scene: DropScene | null = null;
  private readonly spring = new SpringLoad(id => this.selectTab(id));
  private keys = 0;
  // Finishes the previous drag's ghost animation early if a new drag starts.
  private landing: (() => void) | null = null;
  // Host calls run one at a time in order. Moves are coalesced to the latest point while a call
  // is pending. No move may overtake another or the drop.
  private hostCalls: Promise<unknown> = Promise.resolve();
  private next: { transfer: SoundTransfer; point: SoundDragPoint | null } | null = null;
  private outsideFrame = 0;
  private outsidePoint: SoundDragPoint | null = null;
  private lastTold = 0;
  private keepAlive = 0;

  /** For useSyncExternalStore. */
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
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
    if (!moved) return;
    // A tab may have opened under the drag, so its list can be a target now.
    this.scene = null;
    if (this.drag) this.aimNow(this.drag);
  }

  /** Pointerdown on a list row. Becomes a drag after DRAG_THRESHOLD, else a click. */
  press = (event: ReactPointerEvent | PointerEvent, source: SoundDragSource) => {
    if (event.button !== 0 || !event.isPrimary || this.drag) return;
    this.unlisten();
    this.pressed = { pointerId: event.pointerId, x: event.clientX, y: event.clientY, source };
    window.addEventListener("pointermove", this.onMove, true);
    window.addEventListener("pointerup", this.onUp, true);
    window.addEventListener("pointercancel", this.onCancel, true);
    window.addEventListener("blur", this.onBlur);
  };

  /** Cancels the drag (the ghost flies home) or forgets a pending press. */
  cancel() {
    if (this.drag) this.end(false);
    else this.forgetPress();
  }

  private onMove = (event: PointerEvent) => {
    const drag = this.drag;
    if (drag) {
      if (event.pointerId !== drag.pointerId || drag.out?.native) return;
      // A mouse move with no button down means we missed the release. Pen and touch may not
      // report buttons, so only trust this for mice.
      if (event.pointerType === "mouse" && typeof event.buttons === "number" && !(event.buttons & 1)) this.onUp(event);
      else this.move(drag, event.clientX, event.clientY);
      return;
    }
    const pressed = this.pressed;
    if (!pressed || event.pointerId !== pressed.pointerId) return;
    // Missed release.
    if (!(event.buttons & 1)) { this.forgetPress(); return; }
    if (Math.hypot(event.clientX - pressed.x, event.clientY - pressed.y) >= DRAG_THRESHOLD) this.start(pressed, event);
  };

  private onUp = (event: PointerEvent) => {
    const drag = this.drag;
    if (drag) {
      if (event.pointerId !== drag.pointerId || drag.out?.native) return;
      // The release point can differ from the last move.
      this.move(drag, event.clientX, event.clientY);
      this.end(true);
      return;
    }
    const pressed = this.pressed;
    if (!pressed || event.pointerId !== pressed.pointerId) return;
    this.forgetPress();
    pressed.source.onClick?.();
  };

  // The system drag takes the pointer and may take the focus. It ends the drag itself.
  private onCancel = (event: PointerEvent) => {
    if (event.pointerId === (this.drag ?? this.pressed)?.pointerId && !this.drag?.out?.pending) this.cancel();
  };

  private onBlur = () => {
    if (!this.drag?.out?.pending) this.cancel();
  };

  // Capture lost without a release. A normal release ends the drag before this fires.
  private onLost = (event: PointerEvent) => {
    if (this.drag && event.pointerId === this.drag.pointerId && !this.drag.out?.pending) this.end(false);
  };

  // Capture phase so Escape cancels the drag before the focused element sees it.
  private onKey = (event: KeyboardEvent) => {
    if (event.key !== "Escape" || !this.drag || this.drag.out?.pending) return;
    event.preventDefault();
    event.stopPropagation();
    this.end(false);
  };

  private onLayout = () => { this.scene = null; };

  private forgetPress() {
    this.pressed = null;
    this.unlisten();
  }

  private unlisten() {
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
    if (!sounds.length) { this.unlisten(); return; }
    const { sourceId } = pressed.source;
    const home = this.tabs.find(tab => tab.id === sourceId);
    const platform = home?.platform ?? "";
    const transfer = { sourceId, sounds };
    const drag: Drag = { pointerId: event.pointerId, transfer, preview: dragPreview(transfer), platform, family: home?.family, home: { x: pressed.x, y: pressed.y },
      x: event.clientX, y: event.clientY, outside: false, aim: null, told: false, out: null };
    this.drag = drag;
    // Capture on body so moves and the release arrive even outside the window. Capturing a
    // pointer that's already gone throws. Its next move or release ends the drag then.
    try { document.body.setPointerCapture(event.pointerId); } catch { /* pointer gone */ }
    document.body.addEventListener("lostpointercapture", this.onLost);
    window.addEventListener("keydown", this.onKey, true);
    window.addEventListener("resize", this.onLayout);
    window.addEventListener("scroll", this.onLayout, true);
    this.scene = null;
    this.view = { key: ++this.keys, sounds, platform, status: NOWHERE, outside: false, native: false };
    this.changed();
    this.move(drag, event.clientX, event.clientY);
  }

  private move(drag: Drag, x: number, y: number) {
    drag.x = x;
    drag.y = y;
    const outside = outOfWindow(x, y);
    if (outside) this.tellOutside(drag, { x, y });
    else if (drag.outside) this.tellBack(drag);
    drag.outside = outside;
    if (outside && !drag.out) drag.out = this.handOff(drag);
    this.aimNow(drag);
    if (!this.frame) this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      this.place();
    });
  }

  private place() {
    if (this.ghost && this.drag) this.ghost.style.transform = ghostTransform(this.drag.x, this.drag.y);
  }

  /** Updates the drop aim, highlight and spring-load from the pointer position. Outside the
      window there's no aim here. The window underneath handles it. */
  private aimNow(drag: Drag) {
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
    setDropHighlight(drag.outside ? { ...NO_HIGHLIGHT, dragging: true, from: sourceId }
      : highlightOf(aim, target, sourceId, drag.platform, { from: sourceId, panel: this.scene?.panel ?? null, spring: this.spring.pending,
        accent: accentKind(drag.preview.sounds), family: drag.family }));
    const cursor = drag.aim ? "copy" : "hold";
    if (document.documentElement.dataset.soundDrag !== cursor) document.documentElement.dataset.soundDrag = cursor;
    this.show({ status, outside: drag.outside });
  }

  private show(next: { status: DropStatus; outside: boolean }) {
    const view = this.view;
    if (!view) return;
    const native = Boolean(this.drag?.out?.native);
    if (view.outside === next.outside && view.native === native && view.status.kind === next.status.kind
      && view.status.label === next.status.label) return;
    this.view = { ...view, ...next, native };
    this.changed();
  }

  /** Hands the drag to the system. Its moves and end then stand in for the pointer's. */
  private handOff(drag: Drag): DragOut | null {
    if (typeof window.desktop?.dragSoundsOut !== "function") return null;
    return new DragOut(window.desktop, drag.transfer.sourceId, drag.transfer.sounds, {
      moved: point => {
        if (this.drag !== drag) return;
        if (point) this.move(drag, point.x, point.y);
        else this.moveUnknown(drag);
      },
      ended: end => { if (this.drag === drag) this.endOut(drag, end); },
    });
  }

  /** The system drag is somewhere it can't say, so over no Pysar window. */
  private moveUnknown(drag: Drag) {
    if (drag.outside) this.tellBack(drag);
    drag.outside = true;
    this.aimNow(drag);
  }

  private endOut(drag: Drag, end: SoundDragOutEnd) {
    if (end.taken) this.end(true, true);
    else if (end.point) {
      this.move(drag, end.point.x, end.point.y);
      this.end(true);
    }
    else this.end(false);
  }

  private changed() {
    for (const listener of this.listeners) listener();
  }

  /** Sends the outside position at most every OUTSIDE_INTERVAL, and every KEEPALIVE_INTERVAL
      while the pointer is still. */
  private tellOutside(drag: Drag, point: SoundDragPoint) {
    this.outsidePoint = point;
    this.keepAlive ||= window.setInterval(() => {
      if (this.drag !== drag || !drag.outside || performance.now() - this.lastTold < KEEPALIVE_INTERVAL) return;
      this.lastTold = performance.now();
      drag.told = true;
      this.tell(drag.preview, { x: drag.x, y: drag.y });
    }, KEEPALIVE_INTERVAL);
    if (this.outsideFrame) return;
    const tick = () => {
      this.outsideFrame = 0;
      const latest = this.outsidePoint;
      if (!latest || this.drag !== drag) return;
      if (performance.now() - this.lastTold < OUTSIDE_INTERVAL) {
        this.outsideFrame = requestAnimationFrame(tick);
        return;
      }
      this.outsidePoint = null;
      this.lastTold = performance.now();
      drag.told = true;
      this.tell(drag.preview, latest);
    };
    this.outsideFrame = requestAnimationFrame(tick);
  }

  /** Back in the window. Tells the host so the other window drops its ghost. */
  private tellBack(drag: Drag) {
    this.stopTelling();
    if (drag.told) this.tell(drag.preview, null);
    drag.told = false;
  }

  private stopTelling() {
    cancelAnimationFrame(this.outsideFrame);
    this.outsideFrame = 0;
    this.outsidePoint = null;
    window.clearInterval(this.keepAlive);
    this.keepAlive = 0;
  }

  private tell(transfer: SoundTransfer, point: SoundDragPoint | null) {
    const queued = this.next !== null;
    this.next = { transfer, point };
    if (queued) return;
    this.hostCalls = this.hostCalls.then(() => {
      const call = this.next;
      this.next = null;
      return call && inTime(window.desktop.moveSoundDrag(call.transfer, call.point), undefined).catch(() => {});
    });
  }

  /** Drops (commit) or cancels the drag. gone means another app took it, with nothing left to show. */
  private end(commit: boolean, gone = false) {
    const drag = this.drag;
    if (!drag) return;
    this.drag = null;
    drag.out?.dispose();
    this.unlisten();
    try { if (document.body.hasPointerCapture(drag.pointerId)) document.body.releasePointerCapture(drag.pointerId); } catch { /* gone */ }
    cancelAnimationFrame(this.frame);
    this.frame = 0;
    this.stopTelling();
    this.spring.cancel();
    setDropHighlight(NO_HIGHLIGHT);
    delete document.documentElement.dataset.soundDrag;
    if (this.ghost) this.ghost.style.transform = ghostTransform(drag.x, drag.y);
    const key = this.view?.key ?? -1;
    if (gone) {
      if (drag.told) this.tell(drag.preview, null);
      this.finish(key);
      return;
    }
    // The ghost shows again for its way back or in
    this.show({ status: this.view?.status ?? NOWHERE, outside: this.view?.outside ?? false });
    if (commit && drag.outside) {
      // If no other Pysar window takes the sounds, the ghost flies back in from the edge
      // where the pointer left.
      const point = { x: drag.x, y: drag.y };
      this.landing = () => this.finish(key);
      this.hostCalls = this.hostCalls.then(() => inTime(window.desktop.dropSounds(drag.transfer, point), false).catch(() => false)).then(taken => {
        if (drag.told) this.tell(drag.preview, null);
        if (this.view?.key !== key) return;
        if (taken) this.finish(key);
        else this.goBack(drag, { x: Math.max(0, Math.min(innerWidth, point.x)), y: Math.max(0, Math.min(innerHeight, point.y)) });
      }).catch(() => this.finish(key));
      return;
    }
    if (drag.told) this.tell(drag.preview, null);
    if (commit && drag.aim) this.land(drag, drag.aim);
    else this.goBack(drag, { x: drag.x, y: drag.y });
  }

  /** Dropped on a tab or list. The ghost flies in, then the paste sheet opens. */
  private land(drag: Drag, aim: DropAim) {
    const key = this.view?.key ?? -1;
    const to = aim.via === "tab" ? tabMiddle(aim.id) : this.scene?.panel ? middleOf(this.scene.panel) : null;
    let done = false;
    const paste = () => {
      if (done) return;
      done = true;
      this.finish(key);
      requestPaste(drag.transfer, aim.id, "drag");
    };
    this.landing = paste;
    if (this.ghost && to) flyGhost(this.ghost, { x: drag.x, y: drag.y }, to, paste);
    else paste();
  }

  /** No target or cancelled. The ghost flies back to where the drag started. */
  private goBack(drag: Drag, from: SoundDragPoint) {
    const key = this.view?.key ?? -1;
    this.landing = () => this.finish(key);
    this.show({ status: this.view?.status ?? NOWHERE, outside: false });
    if (this.ghost) returnGhost(this.ghost, from, drag.home, () => this.finish(key));
    else this.finish(key);
  }

  /** Clears the view once the ghost of drag `key` is done. */
  private finish(key: number) {
    if (this.view?.key !== key) return;
    this.landing = null;
    this.view = null;
    this.changed();
  }
}

/** The window's SoundDrag. The sound list starts drags with press(), SoundDragGhost renders it.
    Also forgets the sound selections of tabs that closed or moved to another window. */
export function useSoundDrag(tabs: readonly SoundDragTab[], activeId: string | null, select: (id: string) => void): SoundDrag {
  const [drag] = useState(() => new SoundDrag());
  useLayoutEffect(() => { drag.update(tabs, activeId, select); });
  const known = useRef<readonly string[]>([]);
  useLayoutEffect(() => {
    const ids = new Set(tabs.map(tab => tab.id));
    for (const id of known.current) if (!ids.has(id)) forgetSelectedSounds(id);
    known.current = [...ids];
  }, [tabs]);
  useEffect(() => () => drag.cancel(), [drag]);
  return drag;
}
