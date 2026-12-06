import { EditorView } from "@codemirror/view";
import { type RefObject, useEffect, useRef, useState } from "react";
import type { ArchiveDocument, SoundRow } from "../../../shared/archives";
import { useInlineError } from "../../ui/notify/ErrorDetails";
import type { SoundPlayer } from "../player/SoundPlayer";
import { takeRevealStart } from "./editorReveal";
import { draftChanged, type SequenceDraft } from "./sequenceDrafts";

/** The tabs of the panel under the score. */
export type EditorPanel = "code" | "problems" | "references";

function useOutsidePress(open: boolean, inside: RefObject<HTMLElement | null>, setOpen: (open: boolean) => void): void {
  useEffect(() => {
    if (!open) {
      return;
    }

    const away = (event: PointerEvent): void => {
      if (!inside.current?.contains(event.target as Node)) {
        setOpen(false);
      }
    };

    document.addEventListener("pointerdown", away, true);

    return () => {
      document.removeEventListener("pointerdown", away, true);
    };
  }, [open, inside, setOpen]);
}

/** Own the draft editor's controls and persistent DOM references. */
export function useDocumentState(archive: ArchiveDocument, sound: SoundRow, draft: SequenceDraft, player: SoundPlayer) {
  // The inspector opened us to change reserved tracks. Start at the start
  // label.
  const [revealing] = useState(() => takeRevealStart(archive.id, sound.sound_id));
  const [focusSymbol, setFocusSymbol] = useState(() => {
    if (revealing) {
      draft.focusSymbol = draft.entryLabel;
    }
    const current = player.getSnapshot();
    if (
      current.documentId === archive.id &&
      current.sound?.sound_id === sound.sound_id &&
      !current.selection.sequenceDraft &&
      ["playing", "paused", "loading", "ended"].includes(current.status)
    ) {
      draft.focusSymbol = draft.entryLabel;
    }
    return draft.focusSymbol ?? draft.entryLabel;
  });
  const [referenceSymbol, setReferenceSymbol] = useState<string | null>(null);

  // The panel under the score shows one tab, the code first.
  const [panel, setPanel] = useState<EditorPanel>("code");

  // The keyboard docks under the editor, next to the score and the code. It
  // starts closed since the score already plays and shows notes. It comes
  // back open with its draft.
  const [keyboardOpen, setKeyboardOpenState] = useState(draft.keyboardOpen ?? false);
  const setKeyboardOpen = (open: boolean) => {
    draft.keyboardOpen = open;
    setKeyboardOpenState(open);
  };

  // A label's references show in their own tab. Closing them shows the code.
  const showReferences = (symbol: string | null) => {
    setReferenceSymbol(symbol);
    setPanel(symbol ? "references" : "code");
  };
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const [revision, setRevision] = useState(0);
  const [busy, setBusy] = useState(false);

  // The error bar's error, with the Details the host sent.
  const [failure, setError] = useInlineError();
  const error = failure?.message ?? "";
  const [notice, setNotice] = useState("");
  const [cursor, setCursor] = useState({ line: 1, column: 1 });
  const [confirmRevert, setConfirmRevert] = useState(false);
  const revertRef = useRef<HTMLDivElement>(null);
  useOutsidePress(confirmRevert, revertRef, setConfirmRevert);
  const [entireFile, setEntireFile] = useState(draft.entireFile ?? false);
  const [jumpHistory, setJumpHistory] = useState<number[]>([]);
  const [palette, setPalette] = useState(false);
  const [applied, setApplied] = useState(false);

  // Follow: one switch for both the score's paging and the code's scrolling
  // (see onSounding).
  const following = useRef({
    on: true,
    preferred: null as number | null,
    last: null as number | null,
    silentSince: 0,
    quietUntil: 0,
  });

  // The track the code follows, picked in its lane's header. null follows
  // the track that the score points at, like an open lane or a picked note.
  const [followTrack, setFollowTrack] = useState<number | null>(null);

  // Popovers that close on an outside press: Notes and the Revert
  // confirmation.
  const [notesMenu, setNotesMenu] = useState(false);
  const notesRef = useRef<HTMLDivElement>(null);
  useOutsidePress(notesMenu, notesRef, setNotesMenu);

  // Tracks the start label's position through edits and the labels of the last
  // check. Lets "Starts at" follow a rename of the start label in the text.
  const entryAnchor = useRef<{ name: string; pos: number } | null>(null);
  const knownLabels = useRef<Set<string> | null>(null);

  // Bumped when "Starts at" follows a rename. It flashes.
  const [entryFollowed, setEntryFollowed] = useState(0);
  const mounted = useRef(true);
  const reported = useRef(draftChanged(draft));

  // The archive's version can change under the draft, e.g. by undoing an apply.
  // A clean draft follows it. A changed draft asks.
  const [stale, setStale] = useState(false);
  const applying = useRef(false);

  // Line to jump to once another sequence of the file has loaded.
  const pendingJump = useRef<number | null>(null);

  return {
    applying,
    setStale,
    mounted,
    setRevision,
    setError,
    reported,
    setFocusSymbol,
    setNotice,
    setJumpHistory,
    view,
    setEntireFile,
    revision,
    focusSymbol,
    following,
    revealing,
    busy,
    host,
    setReferenceSymbol: showReferences,
    setPalette,
    setCursor,
    entryAnchor,
    pendingJump,
    knownLabels,
    setEntryFollowed,
    cursor,
    setBusy,
    setApplied,
    setConfirmRevert,
    entireFile,
    jumpHistory,
    referenceSymbol,
    notesMenu,
    panel,
    setPanel,
    followTrack,
    setFollowTrack,
    keyboardOpen,
    setKeyboardOpen,
    setNotesMenu,
    notesRef,
    stale,
    failure,
    error,
    notice,
    confirmRevert,
    revertRef,
    palette,
    applied,
    entryFollowed,
  };
}
