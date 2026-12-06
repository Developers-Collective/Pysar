import { SPRING_LOAD_MS } from "./dropTarget";

/**
 * Opens a hovered tab after SPRING_LOAD_MS, like macOS spring-loaded folders.
 * Skips the active tab.
 */
export class SpringLoad {
  private readonly open: (id: string) => void;
  private readonly delay: number;
  private id: string | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(open: (id: string) => void, delay = SPRING_LOAD_MS) {
    this.open = open;
    this.delay = delay;
  }

  /**
   * Report the tab the pointer is over, or null for none. A move to another
   * tab restarts the wait.
   */
  hover(id: string | null, activeId: string | null) {
    if (id === this.id) {
      // The tab became active some other way, e.g. from the keyboard.
      if (id === activeId) {
        this.stop();
      }
      return;
    }
    this.stop();
    this.id = id;
    if (id === null || id === activeId) {
      return;
    }

    this.timer = setTimeout(() => {
      this.timer = null;
      this.open(id);
    }, this.delay);
  }

  /** A tab will open if the pointer stays. */
  get pending(): boolean {
    return this.timer !== null;
  }

  cancel() {
    this.stop();
    this.id = null;
  }

  private stop() {
    if (this.timer !== null) {
      clearTimeout(this.timer);
    }
    this.timer = null;
  }
}

/**
 * How long an incoming drag stays after a pointer event in this page, unless
 * the host reports the drag again.
 *
 * While another window's drag is live, that window holds the pointer and this
 * page gets no pointer events. So a pointer event here means the drag has
 * probably ended.
 */
export const INCOMING_GRACE_MS = 250;

/**
 * How long an incoming drag stays without news from the host. The sending
 * window repeats the drag's position about once a second while the pointer
 * holds still (useSoundDrag).
 */
export const INCOMING_SILENCE_MS = 4000;

/**
 * Ends an incoming drag that the host never closed, like when the sending
 * window closed during the drag.
 */
export class IncomingWatch {
  private readonly gone: () => void;
  private readonly grace: number;
  private readonly silence: number;
  private graceTimer: ReturnType<typeof setTimeout> | null = null;
  private silenceTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(gone: () => void, grace = INCOMING_GRACE_MS, silence = INCOMING_SILENCE_MS) {
    this.gone = gone;
    this.grace = grace;
    this.silence = silence;
  }

  /** Call when the host reports the drag's position. */
  heard() {
    this.stop();
    this.silenceTimer = setTimeout(() => this.end(), this.silence);
  }

  /**
   * Call on a pointer event in this page. The drag ends after the grace
   * period unless the host reports the drag again first. Nothing happens
   * while no incoming drag shows.
   */
  pointer() {
    if (this.silenceTimer === null || this.graceTimer !== null) {
      return;
    }

    this.graceTimer = setTimeout(() => this.end(), this.grace);
  }

  /** Call when the drag left this window or was dropped here. */
  stop() {
    if (this.graceTimer !== null) {
      clearTimeout(this.graceTimer);
    }
    if (this.silenceTimer !== null) {
      clearTimeout(this.silenceTimer);
    }
    this.graceTimer = null;
    this.silenceTimer = null;
  }

  private end() {
    this.stop();
    this.gone();
  }
}
