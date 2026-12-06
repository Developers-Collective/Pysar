import { type RefObject, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { SoundRow } from "../../shared/archives";
import { getSoundRow } from "../core/workspace/archiveHost";
import type { NavItem } from "../core/workspace/sidebarState";
import { type SidebarPlace, useSidebarPlace } from "../ui/sidebar/Sidebar";
import {
  type Archives,
  archiveContent,
  type EditorInspectors,
  type OpenInspector,
  retainEditorInspectors,
  type SidebarAccess,
  showsArchiveDetails,
  updateEditorInspector,
} from "./appModel";

/** Details state shared by the toolbar, navigation and sidebar content. */
export interface Inspector {
  open: boolean;
  setOpen(open: OpenInspector): void;
  toggle: RefObject<HTMLButtonElement | null>;
  close(): void;
  place: SidebarPlace;
  access: SidebarAccess;

  /** Archive Info was requested over the current sound or view's sidebar. */
  archiveAsked: boolean;
  showsArchive: boolean;
  selectNav(item: NavItem): void;
  showSound(sound: SoundRow): void;
}

/** Coordinate Archive Info with sound Details and a view's sidebar takeover. */
export function useInspector(archives: Archives): Inspector {
  const editing = archives.active?.sequence ? archives.active.id : null;
  const visibility = useInspectorVisibility(archives, editing);
  const { setOpen } = visibility;

  // Details has nothing to show without an archive, like on the start page.
  // It stays closed there and opens again with the next archive.
  const open = visibility.open && Boolean(archives.active);
  const toggle = useRef<HTMLButtonElement>(null);

  const close = (): void => {
    // Focus must leave the sidebar before it becomes hidden and inert.
    toggle.current?.focus();
    setOpen(false);
  };

  const place = useSidebarPlace();
  useFreshInspected(archives);

  // Details shows the list's sound only where that sound is in front: in the
  // sound list, a sound file's tab and the editor. Another view shows its own
  // sidebar or Archive Info, never the sound picked before the view opened.
  const content = archives.active ? archiveContent(archives.active) : null;
  const inspected = content?.kind === "view" ? null : (archives.active?.inspected ?? null);

  // Archive Info covers the sound it was requested over. Another sound
  // clears that match. A view can also reclaim Details through access.show.
  const [archiveFor, setArchiveFor] = useState<string | null>(null);
  const inspectedKey = `${archives.activeId}/${inspected?.sound_id}`;
  const archiveAsked = archiveFor === inspectedKey;
  const taken = place.active !== null;
  const showsArchive = showsArchiveDetails(open, Boolean(archives.active), archiveAsked, Boolean(inspected), taken);

  const access = useMemo(
    () => ({
      place,
      open,
      show: (): void => {
        setArchiveFor(null);
        setOpen(true);
      },
    }),
    [place, open, setOpen],
  );

  // Picking Archive Info again restores the sound or the view's sidebar.
  // With neither behind it, close Details instead.
  function selectNav(item: NavItem): void {
    if (item !== "info") {
      archives.setView(item);
      return;
    }

    if (!showsArchive) {
      setArchiveFor(inspectedKey);
      setOpen(true);
      return;
    }

    if (inspected || taken) {
      setArchiveFor(null);
      return;
    }

    close();
  }

  function showSound(sound: SoundRow): void {
    setArchiveFor(null);
    archives.inspect(sound);
    setOpen(true);
  }

  return { open, setOpen, toggle, close, place, access, archiveAsked, showsArchive, selectNav, showSound };
}

/**
 * Keep the inspected sound's row current after an edit.
 *
 * Details picks its panel by the row's type and shows the row's name and
 * states. The list reports a changed row only while it shows the sound. A
 * filter can hide it, and another view has no list at all. So the host is
 * asked for the row after each edit of the archive.
 */
function useFreshInspected(archives: Archives): void {
  const active = archives.active;
  const id = active?.id ?? null;
  const soundId = active?.inspected?.sound_id ?? null;
  const revision = active?.editRevision ?? 0;
  const { inspect } = archives;
  const seen = useRef({ key: "", revision: 0 });

  useEffect(() => {
    const key = `${id}/${soundId}`;
    const last = seen.current;
    seen.current = { key, revision };

    // A newly inspected sound's row is fresh. Only an edit makes it stale.
    if (id === null || soundId === null || last.key !== key || last.revision === revision) {
      return;
    }

    let current = true;
    getSoundRow(id, soundId).then(
      row => {
        // inspect() acts on the tab in front. current says it's still this one.
        if (current && row) {
          inspect(row);
        }
      },
      () => {},
    );

    return () => {
      current = false;
    };
  }, [id, soundId, revision, inspect]);
}

function useInspectorVisibility(archives: Archives, editing: string | null): Pick<Inspector, "open" | "setOpen"> {
  // The editor needs room, so Details starts closed in each editor. Its
  // preference is separate from the list's window-wide preference.
  const [listOpen, setListOpen] = useState(false);
  const [editors, setEditors] = useState<EditorInspectors>({});
  const open = editing ? (editors[editing] ?? false) : listOpen;

  const setOpen = useCallback(
    (value: OpenInspector): void => {
      if (!editing) {
        setListOpen(value);
        return;
      }

      setEditors(current => updateEditorInspector(current, editing, value));
    },
    [editing],
  );

  // Closing an editor discards its preference, even if its tab stays open.
  useEffect(() => {
    setEditors(current => retainEditorInspectors(current, archives.tabs));
  }, [archives.tabs]);

  return { open, setOpen };
}
