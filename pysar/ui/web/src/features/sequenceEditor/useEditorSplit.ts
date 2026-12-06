import { useEffect, useRef, useState } from "react";
import type { ScoreModel } from "./score/scoreModel";
import type { ScoreStatus } from "./score/scoreViewTypes";
import type { EditorLayout, SequenceDraft } from "./sequenceDrafts";

interface SavedEditorLayout {
  share: number | null;
  layout: EditorLayout;
  single: Exclude<EditorLayout, "both">;
}

// Per-window defaults for the next editor. single is the pane a double-click
// switches to.
const remembered: SavedEditorLayout = {
  share: null,
  layout: "both",
  single: "code",
};

// The split is a hairline. Its handle overlaps both panes because the tools
// live in the top bar.
export const STRIP = 1;

interface SplitDrag {
  y: number;
  height: number;
  moved: boolean;
}

/**
 * The editor's layout (score over code, or one alone) and the split between
 * them.
 */
export function useEditorSplit(draft: SequenceDraft, model: ScoreModel | null, status: ScoreStatus) {
  // Score alone still shows the code's tool bar. Code alone shrinks the score
  // to its bar.
  const [layout, setLayoutState] = useState<EditorLayout>(
    () => draft.layout ?? (draft.scoreOpen === false ? "code" : remembered.layout),
  );
  const setLayout = (next: EditorLayout) => {
    draft.layout = next;
    remembered.layout = next;
    if (next !== "both") {
      remembered.single = next;
    }
    setLayoutState(next);
  };
  const [bodySize, setBodySize] = useState({ width: 1000, height: 600 });
  const body = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const observer = new ResizeObserver(() => {
      if (body.current) {
        setBodySize(old =>
          old.width === body.current!.clientWidth && old.height === body.current!.clientHeight
            ? old
            : {
                width: body.current!.clientWidth,
                height: body.current!.clientHeight,
              },
        );
      }
    });
    if (body.current) {
      observer.observe(body.current);
    }
    return () => observer.disconnect();
  }, []);

  // Until dragged, the score gets the room its lanes want within 32-52% of the
  // height. A dragged share sticks and carries over to the next editors.
  // Dragging to the top folds the score into its bar. Dragging to the bottom
  // folds the code away.
  const [share, setShare] = useState<number | null>(draft.scoreShare ?? remembered.share);
  const scorePanel = useRef<HTMLDivElement>(null);
  const trackCount =
    model?.tracks.length ??
    (draft.document.flow?.labels.filter(label => label.kind === "track" && label.included).length ?? 0) + 1;
  const height = Math.max(1, bodySize.height);
  const fitted = (82 + (trackCount <= 3 ? 210 : trackCount * 25)) / height;
  const shareNow = share ?? Math.max(0.32, Math.min(0.52, fitted));
  const maxScore = Math.max(150, height - STRIP - 120);
  const scoreHeight = Math.round(Math.max(150, Math.min(maxScore, height * shareNow)));
  const split = useRef<SplitDrag | null>(null);
  const scoreless = status === "missing" && !model;
  const shown = scoreless ? "code" : layout;
  function startSplit(event: React.PointerEvent<HTMLElement>) {
    if (
      event.button !== 0 ||
      scoreless ||
      (event.target instanceof Element && event.target.closest("button, select, input, [role=dialog]"))
    ) {
      return;
    }

    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);

    // With code alone the split sits under the score's bar.
    const from =
      shown === "code" ? (scorePanel.current?.offsetHeight ?? 0) : shown === "score" ? height - STRIP : scoreHeight;
    split.current = { y: event.clientY, height: from, moved: false };
  }
  function moveSplit(event: React.PointerEvent<HTMLElement>) {
    const state = split.current;
    if (!state || (!state.moved && Math.abs(event.clientY - state.y) < 3)) {
      return;
    }

    state.moved = true;
    const to = state.height + event.clientY - state.y;
    if (shown !== "both") {
      setLayout("both");
    }
    const next = Math.max(150, Math.min(maxScore, to)) / height;
    draft.scoreShare = next;
    remembered.share = next;
    setShare(next);

    // Highlight the split while releasing would fold a pane.
    body.current?.toggleAttribute("data-folding", to < 110 || to > height - STRIP - 70);
  }
  function endSplit(event: React.PointerEvent<HTMLElement>) {
    const state = split.current;
    split.current = null;
    body.current?.removeAttribute("data-folding");
    if (!state?.moved) {
      return;
    }

    const to = state.height + event.clientY - state.y;
    if (to < 110) {
      setLayout("code");
    } else if (to > height - STRIP - 70) {
      setLayout("score");
    }
  }

  /**
   * Double-click: toggles between both panes and the last single-pane layout.
   */
  const toggleLayout = () => setLayout(shown === "both" ? remembered.single : "both");
  const shownShare = () => (shown === "code" ? 150 : shown === "score" ? maxScore : scoreHeight) / height;

  /** Arrow keys move the split. Enter and Space act as a double-click. */
  function keySplit(event: React.KeyboardEvent<HTMLElement>) {
    const step = event.key === "ArrowUp" ? -0.04 : event.key === "ArrowDown" ? 0.04 : 0;
    if (step) {
      event.preventDefault();
      const next = Math.max(150 / height, Math.min(maxScore / height, shownShare() + step));
      if (shown !== "both") {
        setLayout("both");
      }
      draft.scoreShare = next;
      remembered.share = next;
      setShare(next);
    } else if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      toggleLayout();
    }
  }
  return {
    layout,
    setLayout,
    shown,
    scoreless,
    body,
    scorePanel,
    height,
    scoreHeight,
    dragging: split.current?.moved,
    startSplit,
    moveSplit,
    endSplit,
    toggleLayout,
    keySplit,
  };
}
