import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { SoundRow } from "../../shared/archives";
import { type Search, withChipsOf } from "../core/search/soundSearch";
import { onRevealSoundRequested } from "../core/workspace/archiveHost";
import type { RevealRequest } from "../core/workspace/revealSound";
import type { TabView } from "../core/workspace/tabState";
import type { ViewActions } from "../core/workspace/viewActions";
import { type EventFocus, focusEvent } from "../features/alto/altoStructureModel";
import { type Archives, requestedSound } from "./appModel";

// Time in ms that the list has to consume a reveal request. An unseen request
// must not select a sound when the tab is opened much later.
const REVEAL_EXPIRY_MS = 4000;

/** Actions shared by views that need to navigate outside their own content. */
export interface WorkspaceActions {
  /** The sound list clears this request after selecting and scrolling. */
  reveal: RevealRequest | null;
  showInList(id: string, sound: SoundRow): void;

  /** Acknowledge only the request with this nonce, not a newer one. */
  revealed(nonce: number): void;
  viewActions: ViewActions;
  changeSearch(search: Search): void;
  openView(view: TabView): void;
}

/** Connect view requests and host menu actions to the window's active tabs. */
export function useWorkspaceActions(archives: Archives): WorkspaceActions {
  const { reveal, showInList, revealed } = useSoundReveal(archives);

  const showViewSounds = (id: string, query: string): void => {
    const tab = archives.tabs.find(each => each.id === id);
    if (!tab) {
      return;
    }

    // A view's chips replace matching chip keys. Keep the user's words.
    archives.showList(id, withChipsOf(tab.query, query));
    if (id !== archives.activeId) {
      archives.select(id);
    }
  };

  // Alto events open in their archive's Events view. A request from a
  // hidden tab must not change the active archive's view.
  const showViewEvent = (id: string, focus: EventFocus): void => {
    if (id !== archives.activeId) {
      return;
    }

    focusEvent(id, focus);
    archives.setView("events");
  };

  // Keep the context actions stable while they read the latest tab state.
  const latestViewSounds = useRef(showViewSounds);
  latestViewSounds.current = showViewSounds;
  const latestViewEvent = useRef(showViewEvent);
  latestViewEvent.current = showViewEvent;

  const viewActions = useMemo<ViewActions>(
    () => ({
      showSounds: (id, query) => latestViewSounds.current(id, query),
      showEvent: (id, focus) => latestViewEvent.current(id, focus),
    }),
    [],
  );

  // Searching from the title bar always returns to the sound list.
  function changeSearch(search: Search): void {
    if (archives.active) {
      archives.showList(archives.active.id);
    }

    archives.setQuery(search.query);
    if (search.types !== archives.active?.types) {
      archives.setTypes(search.types);
    }
  }

  // Status-bar links open their views even when the editor covers the list.
  function openView(view: TabView): void {
    if (archives.active?.sequence) {
      archives.showSounds();
    }

    archives.setView(view);
  }

  return { reveal, showInList, revealed, viewActions, changeSearch, openView };
}

/** Bring a sound's list forward and let the list finish the reveal. */
function useSoundReveal(archives: Archives): Pick<WorkspaceActions, "reveal" | "showInList" | "revealed"> {
  const [reveal, setReveal] = useState<RevealRequest | null>(null);

  // Repeated requests for the same sound still need distinct acknowledgments.
  const reveals = useRef(0);
  const timer = useRef<number | undefined>(undefined);

  const revealSound = (id: string, sound: SoundRow): void => {
    if (!archives.tabs.some(tab => tab.id === id)) {
      return;
    }

    const nonce = ++reveals.current;
    setReveal({ id, sound, nonce });

    // Forward can return to the view we leave. The list selects and scrolls
    // to the sound once it mounts, then acknowledges this request.
    archives.showList(id);
    if (id !== archives.activeId) {
      archives.select(id);
    }

    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      setReveal(current => (current?.nonce === nonce ? null : current));
    }, REVEAL_EXPIRY_MS);
  };

  // The pending expiry belongs to this window, not the views it switches.
  useEffect(() => {
    return () => window.clearTimeout(timer.current);
  }, []);

  // Consumers keep one callback while it reaches the latest archive state.
  const latestReveal = useRef(revealSound);
  latestReveal.current = revealSound;
  const showInList = useCallback((id: string, sound: SoundRow): void => latestReveal.current(id, sound), []);

  const revealed = useCallback((nonce: number): void => {
    setReveal(current => (current?.nonce === nonce ? null : current));
  }, []);

  // The host subscription is installed once. Read current tabs when it fires.
  const latestArchives = useRef(archives);
  latestArchives.current = archives;

  // Reveal Selected Sound prefers the editor's sequence to the list selection.
  useEffect(() => {
    return onRevealSoundRequested(({ id }) => {
      const { tabs, activeId } = latestArchives.current;
      const target = requestedSound(tabs, id, activeId);
      if (target) {
        latestReveal.current(target.id, target.sound);
      }
    });
  }, []);

  return { reveal, showInList, revealed };
}
