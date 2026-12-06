import {
  type KeyboardEvent,
  type ReactElement,
  type ReactNode,
  type Ref,
  useLayoutEffect,
  useMemo,
  useState,
} from "react";
import { CloseIcon, SidebarIcon } from "../icons";
import { closeSidebarLabel, resizeSidebarLabel, sidebarLabel } from "../shellWords";
import styles from "./Sidebar.module.css";
import { HeaderSlots, type SidebarPlace } from "./SidebarPlace";
import { SidebarResizeHandle, type SidebarResizeProps } from "./SidebarResizeHandle";
import type { Claim } from "./sidebarModel";
import type { SidebarSide } from "./sidebarWidthModel";
import { closeSidebarHint, sidebarHint, toggleSidebarLabel } from "./sidebarWords";

export {
  SidebarHeader,
  type SidebarPlace,
  SidebarPlaces,
  SidebarTakeover,
  useOpenSidebarOnce,
  useSidebarAccess,
  useSidebarPlace,
} from "./SidebarPlace";

interface SidebarToggleProps {
  side: SidebarSide;
  label: string;
  panelId: string;
  open: boolean;
  onToggle(): void;
  buttonRef?: Ref<HTMLButtonElement>;
}

/** Toggle a named sidebar and report its expanded state to screen readers. */
export function SidebarToggle(props: SidebarToggleProps): ReactElement {
  const { side, label, panelId, open, onToggle, buttonRef } = props;
  const action = toggleSidebarLabel(label, open);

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

  /** Enable SidebarTakeover for this sidebar. */
  place?: SidebarPlace;
  children: ReactNode;
}

/** A resizable sidebar whose header stays visible while its body scrolls. */
export function Sidebar(props: SidebarProps): ReactElement {
  const { id, side, title: ownTitle, open, onClose, place, children, ...resize } = props;
  const [actions, setActions] = useState<HTMLElement | null>(null);
  const [notice, setNotice] = useState<HTMLElement | null>(null);
  const slots = useMemo(() => ({ actions, notice }), [actions, notice]);
  const setPlaceSlots = place?.setSlots;

  // The takeover renders elsewhere in React but needs these DOM header slots.
  // Publish them before paint so its actions appear with the content.
  useLayoutEffect(() => {
    setPlaceSlots?.(slots);
  }, [setPlaceSlots, slots]);

  const takeover = place?.active ?? null;
  const title = takeover?.label ?? ownTitle;

  const onKeyDown = (event: KeyboardEvent<HTMLElement>): void => {
    if (event.key === "Escape" && !event.defaultPrevented) {
      event.preventDefault();
      event.stopPropagation();
      onClose();
    }
  };

  return (
    <aside
      id={id}
      className={styles.sidebar}
      data-side={side}
      data-open={open}
      data-takeover={takeover ? "" : undefined}
      aria-label={sidebarLabel(title)}
      aria-hidden={!open}
      inert={!open}
      onKeyDown={onKeyDown}
    >
      <div className={styles.clipper}>
        <div className={styles.panel}>
          <SidebarHeading
            title={title}
            ownTitle={ownTitle}
            takeover={takeover}
            actionsRef={setActions}
            noticeRef={setNotice}
            onClose={onClose}
          />
          <HeaderSlots.Provider value={slots}>
            <div className={styles.content} hidden={Boolean(takeover)}>
              {children}
            </div>
          </HeaderSlots.Provider>
          {/* Takeover content scrolls itself. */}
          {place && <div ref={place.ref} className={styles.takeover} hidden={!takeover} />}
        </div>
      </div>
      {open && <SidebarResizeHandle side={side} panelId={id} label={resizeSidebarLabel(title)} {...resize} />}
    </aside>
  );
}

interface SidebarHeadingProps {
  title: string;
  ownTitle: string;
  takeover: Claim | null;
  actionsRef: Ref<HTMLDivElement>;
  noticeRef: Ref<HTMLDivElement>;
  onClose(): void;
}

function SidebarHeading(props: SidebarHeadingProps): ReactElement {
  const { title, ownTitle, takeover, actionsRef, noticeRef, onClose } = props;

  return (
    <div>
      <div className={styles.heading}>
        <h2>
          <span title={sidebarHint(takeover)}>{takeover?.title ?? ownTitle}</span>
        </h2>
        <div ref={actionsRef} className={styles.actions} />
        <button
          type="button"
          className={styles.close}
          aria-label={closeSidebarLabel(title)}
          title={closeSidebarHint()}
          onClick={onClose}
        >
          <CloseIcon width="16" height="16" strokeWidth={1.5} />
        </button>
      </div>
      <div ref={noticeRef} className={styles.notice} />
    </div>
  );
}
