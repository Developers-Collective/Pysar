// DOM measurement of drop targets: the visible tabs (ArchiveTabs marks them
// with data-tab-id) and the active tab's panel. Callers measure when a drag
// starts and after layout changes, not on every pointer move.

import { clipRect, type DropRect, type DropScene, type TabRect } from "./dropTarget";

function boxOf(element: Element): DropRect {
  const { left, top, right, bottom } = element.getBoundingClientRect();
  return { left, top, right, bottom };
}

function tabItem(id: string): HTMLElement | null {
  return document.querySelector<HTMLElement>(`[data-tab-id="${CSS.escape(id)}"]`);
}

/** Visible tab boxes and the active tab's panel box. */
export function measureDropScene(activeId: string | null): DropScene {
  const tabs: TabRect[] = [];
  for (const item of document.querySelectorAll<HTMLElement>("[data-tab-id]")) {
    const strip = item.closest('[role="tablist"]');
    const box = clipRect(boxOf(item), strip ? boxOf(strip) : null);
    if (box && item.dataset.tabId) {
      tabs.push({ id: item.dataset.tabId, ...box });
    }
  }

  // The active tab's panel is found through its tab button's aria-controls.
  const controls = activeId ? tabItem(activeId)?.querySelector('[role="tab"]')?.getAttribute("aria-controls") : null;
  const panel = controls ? document.getElementById(controls) : null;
  return { tabs, panel: panel && !panel.hidden ? clipRect(boxOf(panel), null) : null, activeId };
}

/**
 * The tab at x, y by hit testing. Overlays with pointer-events: none are
 * skipped. The ghost is one such element.
 */
export function tabIdAt(x: number, y: number): string | null {
  return document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-tab-id]")?.dataset.tabId ?? null;
}

/** Center of the tab's item, or null if it isn't shown. */
export function tabMiddle(id: string): { x: number; y: number } | null {
  const box = tabItem(id)?.getBoundingClientRect();
  return box && box.width ? { x: box.left + box.width / 2, y: box.top + box.height / 2 } : null;
}

export function middleOf(rect: DropRect): { x: number; y: number } {
  return { x: (rect.left + rect.right) / 2, y: (rect.top + rect.bottom) / 2 };
}
