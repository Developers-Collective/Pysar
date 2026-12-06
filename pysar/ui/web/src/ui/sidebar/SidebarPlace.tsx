// A mounted view can replace sidebar content through a portal. The last claim
// wins. Hidden sidebars retain the takeover's mounted content.

import {
  createContext,
  type ReactElement,
  type ReactNode,
  type ReactPortal,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { type Claim, claimSidebar, releaseSidebar } from "./sidebarModel";
import type { SidebarSide } from "./sidebarWidthModel";

/** Portal destination and heading slots shared with a takeover view. */
export interface SidebarPlace {
  element: HTMLElement | null;
  ref(element: HTMLElement | null): void;
  active: Claim | null;
  claim(claim: Claim): void;
  release(owner: symbol): void;
  slots: HeaderSlots;
  setSlots(slots: HeaderSlots): void;
}

interface PlaceAccess {
  place: SidebarPlace;
  open: boolean;
  show(): void;
}

const Places = createContext<Partial<Record<SidebarSide, PlaceAccess>>>({});

/** Own the destination and claims for one sidebar in the window. */
export function useSidebarPlace(): SidebarPlace {
  const [element, ref] = useState<HTMLElement | null>(null);
  const [slots, setSlots] = useState<HeaderSlots>(NO_SLOTS);
  const [claims, setClaims] = useState<Claim[]>([]);

  const claim = useCallback((next: Claim) => setClaims(old => claimSidebar(old, next)), []);
  const release = useCallback((owner: symbol) => setClaims(old => releaseSidebar(old, owner)), []);
  const active = claims.at(-1) ?? null;

  return useMemo(
    () => ({ element, ref, active, claim, release, slots, setSlots }),
    [element, active, claim, release, slots],
  );
}

interface SidebarPlacesProps {
  left: PlaceAccess;
  right?: PlaceAccess;
  children: ReactNode;
}

/** Provide sidebar portal destinations to descendant views. */
export function SidebarPlaces({ left, right, children }: SidebarPlacesProps): ReactElement {
  const value = useMemo(() => ({ left, right }), [left, right]);

  return <Places.Provider value={value}>{children}</Places.Provider>;
}

interface SidebarTakeoverProps {
  side: SidebarSide;
  title: string;
  label: string;
  hint?: string;
  children: ReactNode;
}

/** Replace a sidebar while mounted. The label names it for screen readers. */
export function SidebarTakeover(props: SidebarTakeoverProps): ReactPortal | null {
  const { side, title, label, hint, children } = props;
  const place = useContext(Places)[side]?.place;
  const claim = place?.claim;
  const release = place?.release;

  // Identity survives heading changes so this view keeps its stack position.
  const [owner] = useState(() => Symbol(label));

  // Update the destination heading before paint.
  useLayoutEffect(() => {
    const next: Claim = { owner, title, label };
    if (hint) {
      next.hint = hint;
    }

    claim?.(next);
  }, [claim, owner, title, label, hint]);

  // Release on unmount or when the destination changes, not on heading changes.
  useLayoutEffect(() => {
    return () => release?.(owner);
  }, [release, owner]);

  if (!place?.element || place.active?.owner !== owner) {
    return null;
  }

  const content = <HeaderSlots.Provider value={place.slots}>{children}</HeaderSlots.Provider>;

  return createPortal(content, place.element);
}

/** Reach the enclosing window's sidebar toggle. Null outside its provider. */
export function useSidebarAccess(side: SidebarSide): { open: boolean; show(): void } | null {
  const access = useContext(Places)[side];

  return access ? { open: access.open, show: access.show } : null;
}

/**
 * Open a sidebar once as the calling view mounts, like Details beside a view
 * that shows its selection there. The user can close the sidebar again.
 */
export function useOpenSidebarOnce(side: SidebarSide): void {
  const access = useSidebarAccess(side);
  const opened = useRef(false);

  useEffect(() => {
    if (access && !opened.current) {
      opened.current = true;
      access.show();
    }
  });
}

// Header portals stay visible while the body scrolls. Their content unmounts
// with the inspected view so actions cannot outlive the sound they edit.

/** DOM destinations for content-owned actions and the notice below them. */
export interface HeaderSlots {
  actions: HTMLElement | null;
  notice: HTMLElement | null;
}

const NO_SLOTS: HeaderSlots = { actions: null, notice: null };
export const HeaderSlots = createContext<HeaderSlots>(NO_SLOTS);

/** Keep content-owned actions and notices beside the sidebar heading. */
export function SidebarHeader({ actions, notice }: { actions?: ReactNode; notice?: ReactNode }): ReactElement {
  const slots = useContext(HeaderSlots);

  return (
    <>
      {slots.actions && actions ? createPortal(actions, slots.actions) : null}
      {slots.notice && notice ? createPortal(notice, slots.notice) : null}
    </>
  );
}
