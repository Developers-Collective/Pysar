// Drop targeting for sound drags, shared by local drags (useSoundDrag) and drags from other
// windows (IncomingDrag).
//
// The pure helpers decide where a drop would land (aimAt) and what it would do (dropKind,
// dropStatus). The module-level highlight store at the bottom tells ArchiveTabs and
// WorkspaceDropZone what to light up. They read it with useSyncExternalStore instead of
// taking props through App. SpringLoad and IncomingWatch are the timers.
import type { SoundTransfer } from "../../shared/pasting";

/** Hover time before a tab spring-loads open. Keep in sync with the fill animation in
    ArchiveTabs.module.css. */
export const SPRING_LOAD_MS = 700;

/** Cards in the ghost's stack (DragGhost). */
export const PREVIEW_SOUNDS = 3;

/** Total sounds in a transfer, including ones a drag preview left out. */
export function transferCount(transfer: SoundTransfer): number {
  return transfer.count ?? transfer.sounds.length;
}

/** The truncated transfer sent with each move to other windows (moveSoundDrag). The drop
    sends the full transfer. */
export function dragPreview(transfer: SoundTransfer): SoundTransfer {
  return { sourceId: transfer.sourceId, sounds: transfer.sounds.slice(0, PREVIEW_SOUNDS), count: transferCount(transfer) };
}

/** Whether two transfers belong to the same drag. The host resends it with each point. */
export function sameTransfer(a: SoundTransfer, b: SoundTransfer): boolean {
  return a.sourceId === b.sourceId && transferCount(a) === transferCount(b) && a.sounds.length === b.sounds.length
    && a.sounds.every((sound, index) => sound.soundId === b.sounds[index]?.soundId);
}

/** A box in CSS px from the page's top left. */
export interface DropRect { left: number; top: number; right: number; bottom: number }
/** A tab's visible box, clipped to the tab strip. */
export interface TabRect extends DropRect { id: string }

/** What a drop on a tab does. "copy" for the same platform and family, "port" otherwise.
    "self" (the source tab) and "refused" (a read-only archive) do nothing. */
export type DropKind = "copy" | "port" | "self" | "refused";

/** A drop target tab. */
export interface DropTab {
  id: string;
  /** As the tab strip shows it, like pit.nds / sound_data.sdat. */
  title: string;
  platform: string;
  /** File family like JAudio2 or NW4R (ArchiveTab.family). A copy needs it to match. Unknown
      counts as matching. */
  family?: string;
  /** Pysar can open the archive but not paste into it (ArchiveTab.readOnly). */
  readOnly?: boolean;
}

/** The ghost's chip. platform is the target's for a copy or port, null for "none". */
export interface DropStatus {
  kind: "copy" | "port" | "none";
  label: string;
  platform: string | null;
}

/** What the tab strip and list light up during a drag. */
export interface DropHighlight {
  /** A sound drag is over this window. */
  dragging: boolean;
  /** Source tab of a local drag, null for one from another window. */
  from: string | null;
  /** The tab under the pointer. spring means SpringLoad will open it if the pointer stays. */
  tab: { id: string; kind: DropKind; spring: boolean } | null;
  /** The active tab's list when it's the drop target. */
  zone: { id: string; title: string; platform: string; port: boolean; rect: DropRect } | null;
  /** Sound type whose color the highlight uses (accentKind in pasteWording.ts). */
  accent?: string;
}

export const NO_HIGHLIGHT: DropHighlight = { dragging: false, from: null, tab: null, zone: null };

/** The tab at x, y, or null. Expects clipped, non-overlapping boxes (clipRect). */
export function tabAt(tabs: readonly TabRect[], x: number, y: number): string | null {
  return tabs.find(tab => inside(tab, x, y))?.id ?? null;
}

/** Half-open hit test: left and top edges are inside, right and bottom aren't. */
export function inside(rect: DropRect, x: number, y: number): boolean {
  return x >= rect.left && x < rect.right && y >= rect.top && y < rect.bottom;
}

/** The part of rect visible inside within, or null if none is. */
export function clipRect(rect: DropRect, within: DropRect | null): DropRect | null {
  const box = within ? {
    left: Math.max(rect.left, within.left), top: Math.max(rect.top, within.top),
    right: Math.min(rect.right, within.right), bottom: Math.min(rect.bottom, within.bottom),
  } : { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom };
  return box.right > box.left && box.bottom > box.top ? box : null;
}

/** Where a drop at x, y would go. The tab under the pointer wins (via "tab", even the
    source tab). Otherwise it's the active tab's list if the pointer is over its panel
    (via "list"), unless that list is the source. With anywhere, the active tab takes a
    drop anywhere in the window. Drags from other windows use that. */
export interface DropAim { id: string; via: "tab" | "list" }
export interface DropScene { tabs: readonly TabRect[]; panel: DropRect | null; activeId: string | null }
export function aimAt(scene: DropScene, x: number, y: number, sourceId: string | null, anywhere = false): DropAim | null {
  const tab = tabAt(scene.tabs, x, y);
  if (tab) return { id: tab, via: "tab" };
  const { activeId, panel } = scene;
  if (!activeId || activeId === sourceId) return null;
  return anywhere || (panel && inside(panel, x, y)) ? { id: activeId, via: "list" } : null;
}

/** What a drop on target does. A copy needs the same platform and family. Two families on
    one platform (Wii NW4R and JAudio2) have incompatible files. */
export function dropKind(target: DropTab, sourceId: string | null, sourcePlatform: string, sourceFamily?: string): DropKind {
  if (target.id === sourceId) return "self";
  if (target.readOnly) return "refused";
  const sameFamily = !target.family || !sourceFamily || target.family === sourceFamily;
  return target.platform === sourcePlatform && sameFamily ? "copy" : "port";
}

/** The ghost's chip over target. A port names the family too when only the family differs. */
export function dropStatus(target: DropTab | null, sourceId: string | null, sourcePlatform: string, sourceFamily?: string): DropStatus {
  const kind = target ? dropKind(target, sourceId, sourcePlatform, sourceFamily) : "self";
  if (!target || kind === "self") return { kind: "none", label: "Drop on a tab", platform: null };
  if (kind === "refused") {
    return { kind: "none", label: `Can't paste into ${target.family ?? target.platform} archives yet`, platform: null };
  }
  const where = target.platform === sourcePlatform && target.family ? `${target.platform} (${target.family})` : target.platform;
  return kind === "copy" ? { kind, label: `Copy to ${target.title}`, platform: target.platform }
    : { kind, label: `Port to ${where}`, platform: target.platform };
}

/** The highlight for a drag aimed at target: its tab, or the list outline. */
export function highlightOf(aim: DropAim | null, target: DropTab | null, sourceId: string | null, sourcePlatform: string,
  options: { from: string | null; panel: DropRect | null; spring: boolean; accent?: string | null; family?: string }): DropHighlight {
  const kind = target ? dropKind(target, sourceId, sourcePlatform, options.family) : null;
  return {
    dragging: true,
    from: options.from,
    tab: aim?.via === "tab" && kind ? { id: aim.id, kind, spring: options.spring } : null,
    zone: aim?.via === "list" && target && kind && kind !== "self" && kind !== "refused" && options.panel
      ? { id: target.id, title: target.title, platform: target.platform, port: kind === "port", rect: options.panel } : null,
    ...(options.accent ? { accent: options.accent } : {}),
  };
}

/** Deep equality, so moves that change nothing don't notify listeners. */
export function sameHighlight(a: DropHighlight, b: DropHighlight): boolean {
  if (a.dragging !== b.dragging || a.from !== b.from || a.accent !== b.accent) return false;
  if (a.tab?.id !== b.tab?.id || a.tab?.kind !== b.tab?.kind || a.tab?.spring !== b.tab?.spring) return false;
  if (!a.zone || !b.zone) return a.zone === b.zone;
  const [x, y] = [a.zone.rect, b.zone.rect];
  return a.zone.id === b.zone.id && a.zone.title === b.zone.title && a.zone.platform === b.zone.platform && a.zone.port === b.zone.port
    && x.left === y.left && x.top === y.top && x.right === y.right && x.bottom === y.bottom;
}

export function dropTab(tab: { id: string; title: string; inner: string | null; subtitle?: string | null; qualifier?: string | null; platform: string;
  family?: string; readOnly?: boolean }): DropTab {
  return { id: tab.id, title: tabTitle(tab), platform: tab.platform, family: tab.family, readOnly: tab.readOnly };
}

/** The tab's name as the strip shows it, like pit.nds / sound_data.sdat.

    Mirrors labelText in src/shell/archiveLabel.ts. This module doesn't import it. */
export function tabTitle(tab: { title: string; inner: string | null; subtitle?: string | null; qualifier?: string | null }): string {
  const part = tab.subtitle || (tab.inner ? tab.inner.split("/").pop() || tab.inner : null);
  const name = part ? `${tab.title} / ${part}` : tab.title;
  return tab.qualifier ? `${name} — ${tab.qualifier}` : name;
}

/** Opens a hovered tab after SPRING_LOAD_MS, like macOS spring-loaded folders. Skips the
    active tab. */
export class SpringLoad {
  private readonly open: (id: string) => void;
  private readonly delay: number;
  private id: string | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(open: (id: string) => void, delay = SPRING_LOAD_MS) {
    this.open = open;
    this.delay = delay;
  }

  /** The pointer is over tab id, or over no tab (null). */
  hover(id: string | null, activeId: string | null) {
    if (id === this.id) {
      // The tab became active some other way, e.g. from the keyboard.
      if (id === activeId) this.stop();
      return;
    }
    this.stop();
    this.id = id;
    if (id === null || id === activeId) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      this.open(id);
    }, this.delay);
  }

  /** A tab will open if the pointer stays. */
  get pending(): boolean { return this.timer !== null; }

  cancel() {
    this.stop();
    this.id = null;
  }

  private stop() {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
  }
}

/** Grace period after a local pointer event before an incoming drag is dropped. While the
    other window's drag is live it holds the pointer, so this page gets no pointer events. One
    arriving means the drag probably ended unless the host reports it again. */
export const INCOMING_GRACE_MS = 250;
/** Timeout with no news from the host. The sending window resends about once a second
    while idle (useSoundDrag). */
export const INCOMING_SILENCE_MS = 4000;

/** Ends an incoming drag the host never closed, e.g. because its window closed. */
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

  /** The host reported the drag's position. */
  heard() {
    this.stop();
    this.silenceTimer = setTimeout(() => this.end(), this.silence);
  }

  /** A local pointer event. Ends the drag after the grace period unless the host reports it.
      No-op while no drag shows. */
  pointer() {
    if (this.silenceTimer === null || this.graceTimer !== null) return;
    this.graceTimer = setTimeout(() => this.end(), this.grace);
  }

  /** The drag left or was dropped here. */
  stop() {
    if (this.graceTimer !== null) clearTimeout(this.graceTimer);
    if (this.silenceTimer !== null) clearTimeout(this.silenceTimer);
    this.graceTimer = null;
    this.silenceTimer = null;
  }

  private end() {
    this.stop();
    this.gone();
  }
}

// Highlight store shared by both drag kinds.
let current: DropHighlight = NO_HIGHLIGHT;
const listeners = new Set<() => void>();

/** Publishes the highlight. Pass NO_HIGHLIGHT when the drag ends. */
export function setDropHighlight(next: DropHighlight) {
  if (sameHighlight(current, next)) return;
  current = next;
  for (const listener of listeners) listener();
}

/** For useSyncExternalStore. */
export function subscribeDropHighlight(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function currentDropHighlight(): DropHighlight {
  return current;
}
