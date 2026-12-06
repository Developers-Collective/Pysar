import { type Dispatch, type RefObject, type SetStateAction, useEffect } from "react";

/** Keep palette and note shortcuts available while editor tools have focus. */
export function useEditorKeys(
  setPalette: Dispatch<SetStateAction<boolean>>,
  noteEdit: RefObject<(edit: "transpose" | "velocity", amount: number) => void>,
  getBody: () => HTMLElement | null,
): void {
  useEffect(() => {
    const keydown = (event: KeyboardEvent) => {
      if (event.defaultPrevented) {
        return;
      }

      if ((event.metaKey || event.ctrlKey) && !event.shiftKey && !event.altKey && event.key.toLowerCase() === "p") {
        event.preventDefault();
        setPalette(true);
      } else if (
        (event.metaKey || event.ctrlKey) &&
        event.altKey &&
        (event.key === "ArrowUp" || event.key === "ArrowDown") &&
        !(
          event.target instanceof HTMLInputElement ||
          event.target instanceof HTMLSelectElement ||
          event.target instanceof HTMLTextAreaElement
        )
      ) {
        event.preventDefault();
        noteEdit.current("transpose", (event.key === "ArrowUp" ? 1 : -1) * (event.shiftKey ? 12 : 1));
      }
    };

    // Also when nothing has focus, like after a click on the page background.
    const inEditor = (event: KeyboardEvent) =>
      event.target === document.body ||
      (event.target instanceof Node && Boolean(getBody()?.parentElement?.contains(event.target)));
    const listener = (event: KeyboardEvent) => {
      if (inEditor(event)) {
        keydown(event);
      }
    };
    window.addEventListener("keydown", listener);
    return () => window.removeEventListener("keydown", listener);
  }, []);
}
