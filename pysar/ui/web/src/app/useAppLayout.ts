import { type CSSProperties, type RefObject, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useWindowWidth } from "../shell/nav/SidebarNav";
import { useSidebarLayout } from "../shell/nav/useSidebarLayout";
import { type SidebarPlace, useSidebarPlace } from "../ui/sidebar/Sidebar";
import type { RoomyView } from "../ui/sidebar/sidebarWidthModel";
import { useSidebarWidths } from "../ui/sidebar/useSidebarWidths";
import { type Archives, archiveContent, type SidebarAccess } from "./appModel";

/** The editor portals its navigator into this sidebar. */
export const EDITOR_SIDEBAR = "sequence-sidebar";

interface PanelStyle extends CSSProperties {
  "--left-sidebar-size": string;
  "--right-sidebar-size": string;
  "--workspace-min-size": string;
}

/** Shared sidebar sizes and focus targets for the window's chrome. */
export interface AppLayout {
  sidebar: ReturnType<typeof useSidebarLayout>;
  widths: ReturnType<typeof useSidebarWidths>;
  navigator: SidebarPlace;
  navigatorAccess: SidebarAccess;
  editing: string | null;

  /** Whether the Banks view is in front. It has a player of its own. */
  banks: boolean;

  /** Whether the Waves view is in front. It has a player of its own. */
  waves: boolean;

  /** Whether the Groups view is in front. Nothing in it plays. */
  groups: boolean;

  /** Whether the Players view is in front. Nothing in it plays. */
  players: boolean;
  navShown: boolean;
  editorSidebarOpen: boolean;
  windowWidth: number;
  navRef: RefObject<HTMLElement | null>;
  sidebarToggle: RefObject<HTMLButtonElement | null>;
  resizing: boolean;
  setResizing(resizing: boolean): void;

  /** Restored widths have reached the DOM, so transitions can begin. */
  settled: boolean;
  panelStyle: PanelStyle;
  closeEditorSidebar(): void;
}

/** Keep sidebar sizing and keyboard focus in step with the active view. */
export function useAppLayout(archives: Archives, inspectorOpen: boolean): AppLayout {
  const navigator = useSidebarPlace();

  // Archive navigation and the editor's navigator share a visibility
  // preference across launches. Single-file tabs have no archive navigation.
  const sidebar = useSidebarLayout();
  const editing = archives.active?.sequence ? archives.active.id : null;
  const navShown = sidebar.state.shown && !editing && !archives.active?.file;
  const editorSidebarOpen = sidebar.state.shown && Boolean(editing);
  const windowWidth = useWindowWidth();
  const navRef = useRef<HTMLElement>(null);
  const sidebarToggle = useRef<HTMLButtonElement>(null);
  const [resizing, setResizing] = useState(false);

  // Details starts narrower next to the editor and the Banks, Waves, Groups
  // and Players views.
  const content = archives.active ? archiveContent(archives.active) : null;
  const roomy = editing ? "editor" : roomyView(content, archives.active?.family);
  const widths = useSidebarWidths(editorSidebarOpen, inspectorOpen, roomy, {
    width: sidebar.state.editorWidth,
    onChange: sidebar.setEditorWidth,
  });

  const { setShown } = sidebar;
  const navigatorAccess = useMemo(
    () => ({
      place: navigator,
      open: editorSidebarOpen,
      show: (): void => setShown(true),
    }),
    [navigator, editorSidebarOpen, setShown],
  );

  const settled = useRestoredLayout(sidebar.state.restored);

  // Move focus out of a newly hidden sidebar, including one hidden through
  // the View menu. Layout timing keeps focus out of the inert content.
  useLayoutEffect(() => {
    const focused = document.activeElement;
    if (!focused || focused === document.body) {
      return;
    }

    const inHiddenNav = !navShown && navRef.current?.contains(focused);
    const editorSidebar = document.getElementById(EDITOR_SIDEBAR);
    const inHiddenEditorSidebar = !editorSidebarOpen && editorSidebar?.contains(focused);
    if (inHiddenNav || inHiddenEditorSidebar) {
      sidebarToggle.current?.focus();
    }
  }, [navShown, editorSidebarOpen]);

  const closeEditorSidebar = (): void => {
    sidebarToggle.current?.focus();
    sidebar.setShown(false);
  };

  const panelStyle: PanelStyle = {
    "--left-sidebar-size": `${widths.widths.left}px`,
    "--right-sidebar-size": `${widths.widths.right}px`,
    "--workspace-min-size": `${widths.workspaceMin}px`,
  };

  return {
    sidebar,
    widths,
    navigator,
    navigatorAccess,
    editing,
    navShown,
    banks: roomy === "banks",
    waves: roomy === "waves",
    groups: roomy === "groups",
    players: roomy === "players",
    editorSidebarOpen,
    windowWidth,
    navRef,
    sidebarToggle,
    resizing,
    setResizing,
    settled,
    panelStyle,
    closeEditorSidebar,
  };
}

// The Banks, Waves, Groups and Players views keep the workspace roomy. Other
// views and the sound list don't. Alto archives show their packs and mix in
// the places of Groups and Players, and those keep the usual layout.
function roomyView(content: ReturnType<typeof archiveContent>, family: string | undefined): RoomyView {
  if (content?.kind !== "view") {
    return null;
  }

  if (content.view === "groups" || content.view === "players") {
    return family === "Alto" ? null : content.view;
  }

  return content.view === "banks" || content.view === "waves" ? content.view : null;
}

function useRestoredLayout(restored: boolean): boolean {
  const [settled, setSettled] = useState(false);

  // Wait for the restored widths to reach the DOM before enabling animation.
  // Otherwise the sidebars slide from their defaults on launch.
  useEffect(() => {
    if (!restored) {
      return;
    }

    const frame = window.requestAnimationFrame(() => setSettled(true));

    return () => window.cancelAnimationFrame(frame);
  }, [restored]);

  return settled;
}
