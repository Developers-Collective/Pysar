// Toolbar places let an open view put its own controls into the app toolbar
// through a portal, like the sequence editor's back button or a bank's player.

import {
  createContext,
  type ReactElement,
  type ReactNode,
  type ReactPortal,
  useContext,
  useMemo,
  useState,
} from "react";
import { createPortal } from "react-dom";

/** Where the toolbar's places are in the DOM. null until they mount. */
export interface ToolbarPlaces {
  /** Slot after the sidebar's switch, in place of the history buttons. */
  start: HTMLElement | null;

  /** Slot before the Details switch. */
  end: HTMLElement | null;

  /** Slot before the player bar's time display. */
  display: HTMLElement | null;

  /** Slot replacing the player bar for a view with its own playback. */
  player: HTMLElement | null;

  /** Slot in the toolbar's middle for the action buttons of a view. */
  actions: HTMLElement | null;
}

/** Ref callbacks that register the toolbar's portal destinations. */
export interface ToolbarPlaceRefs {
  start(element: HTMLElement | null): void;
  end(element: HTMLElement | null): void;
  display(element: HTMLElement | null): void;
  player(element: HTMLElement | null): void;
  actions(element: HTMLElement | null): void;
}

const NONE: ToolbarPlaces = { start: null, end: null, display: null, player: null, actions: null };
const Places = createContext<ToolbarPlaces>(NONE);

/** Own the toolbar's places: refs for the toolbar, places for its views. */
export function useToolbarPlaces(): { places: ToolbarPlaces; refs: ToolbarPlaceRefs } {
  const [start, setStart] = useState<HTMLElement | null>(null);
  const [end, setEnd] = useState<HTMLElement | null>(null);
  const [display, setDisplay] = useState<HTMLElement | null>(null);
  const [player, setPlayer] = useState<HTMLElement | null>(null);
  const [actions, setActions] = useState<HTMLElement | null>(null);

  const places = useMemo(() => ({ start, end, display, player, actions }), [start, end, display, player, actions]);
  const refs = useMemo(
    () => ({ start: setStart, end: setEnd, display: setDisplay, player: setPlayer, actions: setActions }),
    [],
  );

  return { places, refs };
}

interface ToolbarPlaceProviderProps {
  places: ToolbarPlaces;
  children: ReactNode;
}

/** Provide toolbar portal destinations to descendant views. */
export function ToolbarPlaceProvider({ places, children }: ToolbarPlaceProviderProps): ReactElement {
  return <Places.Provider value={places}>{children}</Places.Provider>;
}

interface ToolbarTakeoverProps {
  at: keyof ToolbarPlaces;
  children: ReactNode;
}

/**
 * Show children in one of the toolbar's places. Nothing shows while the
 * toolbar has no such place, for example before it mounts.
 */
export function ToolbarTakeover({ at, children }: ToolbarTakeoverProps): ReactPortal | null {
  const element = useContext(Places)[at];

  return element ? createPortal(children, element) : null;
}
