import type { SoundDragOutEnd } from "../../../shared/dragging";
import type { SoundDragPoint, SoundTransfer } from "../../../shared/pasting";
import { DragOut } from "../../core/drops/dragOut";
import { dragOutHost, moveSoundDrag } from "./pasteHost";
import type { SoundDrag } from "./SoundDrag";
import type { Drag } from "./soundDragTypes";

/** Coordinate native dragging and relay pointer positions between windows. */
export class NativeSoundDrag {
  private readonly owner: SoundDrag;
  constructor(owner: SoundDrag) {
    this.owner = owner;
  }

  // Host calls run one at a time in order. Moves are coalesced to the latest
  // point while a call is pending. No move may overtake another or the drop.
  hostCalls: Promise<unknown> = Promise.resolve();

  private next: { transfer: SoundTransfer; point: SoundDragPoint | null } | null = null;

  private outsideFrame = 0;

  private outsidePoint: SoundDragPoint | null = null;

  private lastTold = 0;

  private keepAlive = 0;

  /**
   * Hands the drag to the system. The system drag's moves and its end then
   * stand in for the pointer's. Null when the host can't start a system drag.
   */
  handOff(drag: Drag): DragOut | null {
    if (typeof window === "undefined") {
      return null;
    }

    return new DragOut(dragOutHost, drag.transfer.sourceId, drag.transfer.sounds, {
      moved: point => {
        if (this.owner.drag !== drag) {
          return;
        }

        if (point) {
          this.owner.move(drag, point.x, point.y);
        } else {
          this.moveUnknown(drag);
        }
      },
      ended: end => {
        if (this.owner.drag === drag) {
          this.endOut(drag, end);
        }
      },
    });
  }

  /**
   * Handles a system drag whose position the system doesn't report. The drag
   * then counts as over no Pysar window.
   */
  private moveUnknown(drag: Drag) {
    if (drag.outside) {
      this.tellBack(drag);
    }
    drag.outside = true;
    this.owner.aimNow(drag);
  }

  private endOut(drag: Drag, end: SoundDragOutEnd) {
    if (end.taken) {
      this.owner.end(true, true);
    } else if (end.point) {
      this.owner.move(drag, end.point.x, end.point.y);
      this.owner.end(true);
    } else {
      this.owner.end(false);
    }
  }

  /**
   * Sends the host the drag's position outside this window. The position goes
   * out at most once per OUTSIDE_INTERVAL. While the pointer holds still, the
   * last position goes out again every KEEPALIVE_INTERVAL.
   */
  tellOutside(drag: Drag, point: SoundDragPoint) {
    this.outsidePoint = point;
    this.keepAlive ||= window.setInterval(() => {
      if (this.owner.drag !== drag || !drag.outside || performance.now() - this.lastTold < KEEPALIVE_INTERVAL) {
        return;
      }

      this.lastTold = performance.now();
      drag.told = true;
      this.tell(drag.preview, { x: drag.x, y: drag.y });
    }, KEEPALIVE_INTERVAL);
    if (this.outsideFrame) {
      return;
    }

    const tick = () => {
      this.outsideFrame = 0;
      const latest = this.outsidePoint;
      if (!latest || this.owner.drag !== drag) {
        return;
      }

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

  /**
   * Stops sending the drag's position to the host. Call it when the drag
   * comes back into this window or its position becomes unknown. If the host
   * had heard of the drag, it now gets a null position and the other window
   * drops its ghost.
   */
  tellBack(drag: Drag) {
    this.stopTelling();
    if (drag.told) {
      this.tell(drag.preview, null);
    }
    drag.told = false;
  }

  stopTelling() {
    cancelAnimationFrame(this.outsideFrame);
    this.outsideFrame = 0;
    this.outsidePoint = null;
    window.clearInterval(this.keepAlive);
    this.keepAlive = 0;
  }

  tell(transfer: SoundTransfer, point: SoundDragPoint | null) {
    const queued = this.next !== null;
    this.next = { transfer, point };
    if (queued) {
      return;
    }

    this.hostCalls = this.hostCalls.then(() => {
      const call = this.next;
      this.next = null;
      return call && moveSoundDrag(call.transfer, call.point);
    });
  }
}

// Max rate of position updates to the host while outside the window.
export const OUTSIDE_INTERVAL = 1000 / 30;

// Resend the position at least this often while the pointer is still. The
// receiving window drops a drag it hasn't heard from in a while
// (IncomingWatch).
export const KEEPALIVE_INTERVAL = 1000;
