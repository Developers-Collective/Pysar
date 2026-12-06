import {
  type KeyboardEvent,
  type RefObject,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { closePageMenus, onClosePageMenus } from "../../core/menuState";
import { groupMembers } from "../../core/workspace/tabGroups";
import { matches, type SearchTab } from "./tabSearchModel";

/** Archives and the representative strip tabs shown by the overflow list. */
export interface TabSearchProps {
  tabs: readonly SearchTab[];
  strip: readonly SearchTab[];
  activeId: string | null;
  onSelect(id: string): void;
}

/** Focus and selection for the tab overflow dialog. */
export interface TabSearchState {
  button: RefObject<HTMLButtonElement | null>;
  layer: RefObject<HTMLDialogElement | null>;

  /** Viewport offsets in px. Null means the dialog is closed. */
  open: { top: number; right: number } | null;
  query: string;
  changeQuery(query: string): void;

  /** Index in shown of the highlighted row. Enter picks that row. */
  highlight: number;
  setHighlight(index: number): void;
  listId: string;

  /** The strip tabs that match the query. */
  shown: SearchTab[];

  /** Pass false when another menu needs to keep focus as this dialog closes. */
  close(refocus?: boolean): void;
  show(): void;
  pick(id: string): void;
  onKeyDown(event: KeyboardEvent): void;
}

/** Position the tab search by its button and return focus when closed. */
export function useTabSearch({ tabs, strip, activeId, onSelect }: TabSearchProps): TabSearchState {
  const button = useRef<HTMLButtonElement>(null);
  const layer = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState<TabSearchState["open"]>(null);
  const [query, setQuery] = useState("");
  const [highlight, setHighlight] = useState(0);
  const listId = useId();

  const shown = useMemo(
    () => strip.filter(tab => matches(tab, groupMembers(tabs, tab.id), query)),
    [strip, tabs, query],
  );

  const close = (refocus = true): void => {
    layer.current?.close();
    setOpen(null);
    if (refocus) {
      button.current?.focus();
    }
  };

  // Opening another page menu closes this dialog without taking focus back.
  useEffect(() => {
    return onClosePageMenus(() => close(false));
  }, []);

  // The dialog must mount before it can enter the browser's modal layer.
  useLayoutEffect(() => {
    if (open && layer.current && !layer.current.open) {
      layer.current.showModal();
    }
  }, [open]);

  const show = (): void => {
    const bounds = button.current?.getBoundingClientRect();
    if (!bounds) {
      return;
    }

    closePageMenus();
    setQuery("");

    // Highlight the strip tab whose group holds the active archive.
    const current = strip.findIndex(tab => groupMembers(tabs, tab.id).some(member => member.id === activeId));
    setHighlight(Math.max(0, current));
    setOpen({ top: bounds.bottom + 6, right: Math.max(8, window.innerWidth - bounds.right) });
  };

  const pick = (id: string): void => {
    close();
    onSelect(id);
  };

  const onKeyDown = (event: KeyboardEvent): void => {
    if ((event.key === "ArrowDown" || event.key === "ArrowUp") && shown.length > 0) {
      event.preventDefault();
      const step = event.key === "ArrowDown" ? 1 : -1;
      setHighlight(index => (index + step + shown.length) % shown.length);
      return;
    }

    const picked = shown[highlight];
    if (event.key === "Enter" && picked) {
      event.preventDefault();
      pick(picked.id);
    }
  };

  const changeQuery = (value: string): void => {
    setQuery(value);
    setHighlight(0);
  };

  return {
    button,
    layer,
    open,
    query,
    changeQuery,
    highlight,
    setHighlight,
    listId,
    shown,
    close,
    show,
    pick,
    onKeyDown,
  };
}
