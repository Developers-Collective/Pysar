import { createContext, useCallback, useContext, useLayoutEffect, useMemo, useState, type ReactNode, type Ref } from "react";
import { createPortal } from "react-dom";
import { CloseIcon, SidebarIcon } from "../icons";
import { SidebarResizeHandle, type SidebarResizeProps } from "./SidebarResizeHandle";
import type { SidebarSide } from "./useSidebarWidths";
import styles from "./Sidebar.module.css";

// Sidebar takeover. A component elsewhere in the window can replace a sidebar's content while
// it's mounted, like the sequence editor's navigator. App creates the place (useSidebarPlace) and
// passes it to the Sidebar and to the workspace via SidebarPlaces. SidebarTakeover portals its
// children there with its own title. The last one mounted wins. The sidebar's own content returns
// when it unmounts. Takeover content stays mounted while the sidebar is hidden. It gets the
// sidebar's header slots like the sidebar's own content does.
interface Claim { owner: symbol; title: string; label: string; hint?: string }
export interface SidebarPlace {
  element: HTMLElement | null; ref(element: HTMLElement | null): void;
  active: Claim | null;
  claim(claim: Claim): void; release(owner: symbol): void;
  slots: HeaderSlots; setSlots(slots: HeaderSlots): void;
}
interface PlaceAccess { place: SidebarPlace; open: boolean; show(): void }
const Places = createContext<Partial<Record<SidebarSide, PlaceAccess>>>({});

export function useSidebarPlace(): SidebarPlace {
  const [element, ref] = useState<HTMLElement | null>(null);
  const [slots, setSlots] = useState<HeaderSlots>(NO_SLOTS);
  const [claims, setClaims] = useState<Claim[]>([]);
  const claim = useCallback((next: Claim) => setClaims(old => {
    const at = old.findIndex(each => each.owner === next.owner);
    if (at < 0) return [...old, next];
    if (old[at]!.title === next.title && old[at]!.label === next.label && old[at]!.hint === next.hint) return old;
    return old.map((each, i) => i === at ? next : each);
  }), []);
  const release = useCallback((owner: symbol) => setClaims(old => old.some(each => each.owner === owner) ? old.filter(each => each.owner !== owner) : old), []);
  const active = claims.at(-1) ?? null;
  return useMemo(() => ({ element, ref, active, claim, release, slots, setSlots }), [element, active, claim, release, slots]);
}

/** Provides the sidebars' places to descendants */
export function SidebarPlaces({ left, right, children }: { left: PlaceAccess; right?: PlaceAccess; children: ReactNode }) {
  const value = useMemo(() => ({ left, right }), [left, right]);
  return <Places.Provider value={value}>{children}</Places.Provider>;
}

/** Replaces a sidebar's content with children while mounted.

    label names the sidebar for assistive technology, like "Sequence". hint is the title's
    tooltip and defaults to label and title. */
export function SidebarTakeover({ side, title, label, hint, children }: { side: SidebarSide; title: string; label: string; hint?: string; children: ReactNode }) {
  const access = useContext(Places)[side];
  const [owner] = useState(() => Symbol(label));
  const claim = access?.place.claim, release = access?.place.release;
  useLayoutEffect(() => { claim?.({ owner, title, label, ...(hint ? { hint } : {}) }); }, [claim, owner, title, label, hint]);
  useLayoutEffect(() => () => release?.(owner), [release, owner]);
  const place = access?.place;
  return place?.element && place.active?.owner === owner
    ? createPortal(<HeaderSlots.Provider value={place.slots}>{children}</HeaderSlots.Provider>, place.element) : null;
}

export function useSidebarAccess(side: SidebarSide): { open: boolean; show(): void } | null {
  const access = useContext(Places)[side];
  return access ? { open: access.open, show: access.show } : null;
}

// Header slots for the sidebar's content to portal into. They stay visible while the content
// scrolls. An inspector puts its Apply and Reset there, with a notice line below. Slot content
// unmounts with the content, like when another sound is inspected.
interface HeaderSlots { actions: HTMLElement | null; notice: HTMLElement | null }
const NO_SLOTS: HeaderSlots = { actions: null, notice: null };
const HeaderSlots = createContext<HeaderSlots>(NO_SLOTS);

/** Portals actions next to the enclosing sidebar's title and notice into the line below */
export function SidebarHeader({ actions, notice }: { actions?: ReactNode; notice?: ReactNode }) {
  const slots = useContext(HeaderSlots);
  return <>
    {slots.actions && actions ? createPortal(actions, slots.actions) : null}
    {slots.notice && notice ? createPortal(notice, slots.notice) : null}
  </>;
}

interface SidebarToggleProps {
  side: SidebarSide;
  label: string;
  panelId: string;
  open: boolean;
  onToggle(): void;
  buttonRef?: Ref<HTMLButtonElement>;
}

export function SidebarToggle({ side, label, panelId, open, onToggle, buttonRef }: SidebarToggleProps) {
  const action = `${open ? "Hide" : "Show"} ${label.toLowerCase()} sidebar`;
  return (
    <button
      ref={buttonRef}
      type="button"
      className={styles.toggle}
      aria-label={action}
      title={action}
      aria-expanded={open}
      aria-controls={panelId}
      onClick={onToggle}
    >
      <SidebarIcon side={side} open={open} width="20" height="20" />
    </button>
  );
}

interface SidebarProps extends SidebarResizeProps {
  id: string;
  side: SidebarSide;
  title: string;
  open: boolean;
  onClose(): void;
  /** Enables SidebarTakeover for this sidebar */
  place?: SidebarPlace;
  children: ReactNode;
}

export function Sidebar({ id, side, title: ownTitle, open, onClose, place, children, ...resize }: SidebarProps) {
  const [actions, setActions] = useState<HTMLElement | null>(null);
  const [notice, setNotice] = useState<HTMLElement | null>(null);
  const slots = useMemo(() => ({ actions, notice }), [actions, notice]);
  const setPlaceSlots = place?.setSlots;
  useLayoutEffect(() => { setPlaceSlots?.(slots); }, [setPlaceSlots, slots]);
  const takeover = place?.active ?? null;
  const title = takeover?.label ?? ownTitle;
  return (
    <aside
      id={id}
      className={styles.sidebar}
      data-side={side}
      data-open={open}
      data-takeover={takeover ? "" : undefined}
      aria-label={`${title} sidebar`}
      aria-hidden={!open}
      inert={!open}
      onKeyDown={(event) => {
        if (event.key === "Escape" && !event.defaultPrevented) {
          event.preventDefault();
          event.stopPropagation();
          onClose();
        }
      }}
    >
      <div className={styles.clipper}>
        <div className={styles.panel}>
          <div>
            <div className={styles.heading}>
              <h2><span title={takeover?.hint ?? (takeover && takeover.title !== takeover.label ? `${takeover.label}: ${takeover.title}` : undefined)}>{takeover?.title ?? ownTitle}</span></h2>
              <div ref={setActions} className={styles.actions} />
              <button type="button" className={styles.close} aria-label={`Close ${title.toLowerCase()} sidebar`} title="Close sidebar (Esc)" onClick={onClose}>
                <CloseIcon width="16" height="16" strokeWidth={1.5} />
              </button>
            </div>
            <div ref={setNotice} className={styles.notice} />
          </div>
          <HeaderSlots.Provider value={slots}>
            <div className={styles.content} hidden={Boolean(takeover)}>{children}</div>
          </HeaderSlots.Provider>
          {/* Takeover content scrolls itself */}
          {place && <div ref={place.ref} className={styles.takeover} hidden={!takeover} />}
        </div>
      </div>
      {open && <SidebarResizeHandle side={side} panelId={id} title={title} {...resize} />}
    </aside>
  );
}
