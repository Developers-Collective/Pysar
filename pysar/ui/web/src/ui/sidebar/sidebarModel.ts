// Takeovers form a stack so unmounting the newest reveals the previous one.
// Resize helpers use CSS px and keep pointer movement independent of React.

import type { SidebarSide } from "./sidebarWidthModel";

/** One mounted view's claim to a sidebar and its heading. */
export interface Claim {
  owner: symbol;
  title: string;
  label: string;
  hint?: string;
}

/**
 * Add a claim on top of the stack, or update the heading of an owner that
 * already has a claim without moving it. Return the same array when nothing
 * changed.
 */
export function claimSidebar(claims: Claim[], next: Claim): Claim[] {
  const at = claims.findIndex(each => each.owner === next.owner);
  if (at < 0) {
    return [...claims, next];
  }

  const current = claims[at]!;
  if (current.title === next.title && current.label === next.label && current.hint === next.hint) {
    return claims;
  }

  return claims.map((each, i) => (i === at ? next : each));
}

/** Remove an owner's claim. Return the same array when the owner has none. */
export function releaseSidebar(claims: Claim[], owner: symbol): Claim[] {
  if (!claims.some(each => each.owner === owner)) {
    return claims;
  }

  return claims.filter(each => each.owner !== owner);
}

/** Pointer origin and width at the start of a resize gesture. */
export interface SidebarDrag {
  pointer: number;
  x: number;
  width: number;
}

/**
 * Return a sidebar's width with its divider dragged to x. Moving right widens
 * the left sidebar and narrows the right one.
 */
export function draggedWidth(start: SidebarDrag, x: number, side: SidebarSide): number {
  return start.width + (x - start.x) * (side === "left" ? 1 : -1);
}

/**
 * Return a sidebar's width after an arrow key on its divider. The key moves
 * the divider by 8 px, or by 32 px with Shift.
 */
export function steppedWidth(width: number, key: string, shift: boolean, side: SidebarSide): number {
  const direction = side === "left" ? 1 : -1;
  const step = shift ? 32 : 8;

  return width + (key === "ArrowRight" ? 1 : -1) * direction * step;
}
