// Replace audio: the sheet, and dropping a file on a sound in the list. The
// right-click menu, Details and the command box open it through openReplace().
// The sound list attaches useReplaceDrop() to its rows' container and renders
// the overlay it returns.
//
// The rows' contract with useReplaceDrop(): every row element carries
// data-sound-id="<id>", and with it data-sound-name="<name>" and
// data-sound-kind="seq" | "wave" | "strm". The overlay is fixed to the
// viewport and mounts on the body. Inside the list it would be placed against
// the rows' container instead: that container's layout containment makes it
// the anchor of fixed boxes, like a transform would.

import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { DRAGGED_FILES } from "../../core/drops/fileDropModel";
import { type FilePoint, useFileDrop } from "../../core/drops/fileDrops";
import { fileName as baseName, soundLabel } from "../../core/wording/words";
import { type ReplaceRequest, ReplaceSheet } from "./ReplaceSheet";
import styles from "./ReplaceSheet.module.css";
import { allReplaceExtensions, dropText, fittingName, isReplaceKind, replaceTakes } from "./replaceModel";
import type { ReplaceKind } from "./replaceTypes";
import { takesOnly } from "./replaceWords";

type Shown = ReplaceRequest & { nonce: number };

let current: Shown | null = null;
let nonce = 0;
const listeners = new Set<() => void>();

function show(request: Shown | null) {
  current = request;
  for (const listener of listeners) {
    listener();
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * Opens the Replace sheet for a sound. Pass path for a file that was dropped
 * on the sound. The sheet then skips the file picker.
 */
export function openReplace(sessionId: string, soundId: number, path?: string): void {
  show({ sessionId, soundId, path, nonce: ++nonce });
}

/** App mounts this once. It renders the Replace sheet while one is open. */
export function ReplaceSheetHost() {
  const request = useSyncExternalStore(subscribe, () => current);

  // Stable for one request. An older sheet that finishes after a newer
  // request came in doesn't close the newer sheet.
  const close = useCallback(() => {
    if (current === request) {
      show(null);
    }
  }, [request]);
  if (!request) {
    return null;
  }

  return <ReplaceSheet key={request.nonce} request={request} onClose={close} />;
}

interface Row {
  soundId: number;
  name: string;
  kind: ReplaceKind | null;
  box: DOMRect;
}

function rowAt(container: HTMLElement | null, point: FilePoint | null): Row | null {
  if (!container || !point) {
    return null;
  }

  const element = document.elementFromPoint(point.x, point.y)?.closest<HTMLElement>("[data-sound-id]");
  if (!element || !container.contains(element)) {
    return null;
  }

  const soundId = Number(element.dataset.soundId);
  if (!Number.isInteger(soundId)) {
    return null;
  }

  const kind = element.dataset.soundKind;
  return {
    soundId,
    name: element.dataset.soundName ?? "",
    kind: isReplaceKind(kind) ? kind : null,
    box: element.getBoundingClientRect(),
  };
}

/**
 * Lets files be dropped on the list's rows to replace that row's sound.
 *
 * ref goes on the element holding the rows. Render overlay anywhere: it shows
 * over the window while a file is over a row.
 */
export function useReplaceDrop(sessionId: string | null): {
  ref: (element: HTMLElement | null) => void;
  overlay: ReactNode;
} {
  const container = useRef<HTMLElement | null>(null);
  const drop = useFileDrop<HTMLElement>(
    (paths, point) => {
      const row = rowAt(container.current, point);
      if (!sessionId || !row) {
        return;
      }

      const fitting = row.kind ? paths.find(path => fittingName([baseName(path)], row.kind!)) : undefined;
      openReplace(sessionId, row.soundId, fitting ?? paths[0]);
    },
    { extensions: allReplaceExtensions(), disabled: !sessionId },
  );
  const names = useDraggedNames(drop.over);

  const attach = drop.ref;
  const ref = useCallback(
    (element: HTMLElement | null) => {
      container.current = element;
      attach(element);
    },
    [attach],
  );

  const row = useMemo(() => rowAt(container.current, drop.point), [drop.point]);
  let overlay: ReactNode = null;
  if (drop.over && drop.point && row) {
    const named = names && row.kind ? fittingName(names, row.kind) : null;

    // The names of the dragged files are known, and none of them fits the
    // kind of this row's sound.
    const refused = names !== null && row.kind !== null && named === null;
    const label = refused
      ? takesOnly(soundLabel(row.soundId, row.name), replaceTakes(row.kind!))
      : dropText(row.soundId, row.name, drop.certain ? named : null);
    const layer = (
      <div className={styles.dropLayer} aria-hidden="true">
        {!refused && (
          <div
            className={styles.dropRow}
            style={{
              left: row.box.left,
              top: row.box.top,
              width: row.box.width,
              height: row.box.height,
            }}
          />
        )}
        <div
          className={styles.dropLabel}
          data-refused={refused || undefined}
          style={{
            left: drop.point.x + 14,
            top: drop.point.y + 16,
          }}
        >
          {label}
        </div>
      </div>
    );
    overlay = createPortal(layer, document.body);
  }
  return { ref, overlay };
}

/**
 * The names of the files dragged over the list, like ["title.wav"]. null
 * while no files are over the list, and on Windows. The Windows shell doesn't
 * tell the names during a drag. fileDrops.ts asks gui_lib for them too but
 * doesn't share the answer.
 */
function useDraggedNames(over: boolean): string[] | null {
  const [names, setNames] = useState<string[] | null>(null);
  useEffect(() => {
    if (!over) {
      setNames(null);
      return;
    }
    let live = true;
    window.pywebview?.api?.call(DRAGGED_FILES).then(
      answer => {
        const value = "value" in answer ? answer.value : null;
        const listed = Array.isArray(value)
          ? value.filter((name): name is string => typeof name === "string").map(baseName)
          : [];
        if (live) {
          setNames(listed.length > 0 ? listed : null);
        }
      },
      () => {},
    );
    return () => {
      live = false;
    };
  }, [over]);
  return names;
}
