import { host, on } from "./hostBridge";

/** The kinds of step a page notes. The host takes no others. */
export type ActionKind = "command" | "click" | "edit" | "error";

interface Noted {
  at: number;
  kind: ActionKind;
  text: string;
}

/** An archive's edit, undo or redo, as desktop.archiveChanged sends it. */
interface ArchiveChange {
  action: string;
  description: string | null;
}

// Hand steps over this long after the first new one.
const FLUSH_MS = 1000;

// The most steps kept while the host doesn't take them.
const KEPT = 200;

// A step's text is cut to this many characters.
const TEXT_LIMIT = 120;

// The controls whose clicks count. Text fields aren't among them.
const CONTROLS = [
  "button",
  "a[href]",
  "summary",
  "select",
  "input[type=checkbox]",
  "input[type=radio]",
  "[role=button]",
  "[role=menuitem]",
  "[role=menuitemcheckbox]",
  "[role=menuitemradio]",
  "[role=tab]",
  "[role=option]",
  "[role=row]",
  "[role=treeitem]",
  "[role=switch]",
].join(",");

const pending: Noted[] = [];
let timer = 0;

/** Note a step for the next problem report, like a command that ran. */
export function noteAction(kind: ActionKind, text: string): void {
  pending.push({ at: Date.now(), kind, text: squeezed(text) });
  pending.splice(0, Math.max(0, pending.length - KEPT));
  if (!timer && typeof window !== "undefined") {
    timer = window.setTimeout(() => void flushActions(), FLUSH_MS);
  }
}

/** Hand the noted steps to the host now, like before a report is made. */
export function flushActions(): Promise<void> {
  window.clearTimeout(timer);
  timer = 0;
  if (!pending.length) {
    return Promise.resolve();
  }

  // The steps are lost when the host can't take them. A trail isn't worth
  // retrying for.
  return host<void>("noteActions", pending.splice(0)).catch(() => {});
}

/**
 * Name the control that a click hit, like "#117 SE_JUMP".
 *
 * Returns null for a click outside any control, such as on text or a field.
 */
export function controlName(target: Element): string | null {
  const control = target.closest(CONTROLS);
  if (!control) {
    return null;
  }

  // A checkbox or a select is named by its label. A select's own text would
  // list all of its options.
  const field = control instanceof HTMLInputElement || control instanceof HTMLSelectElement;
  const text = field ? control.labels?.[0]?.textContent : control.textContent;
  const name = control.getAttribute("aria-label") || control.getAttribute("title") || text || "";

  return squeezed(name) || null;
}

/**
 * Note the window's clicks and edits from now on. Return a function that
 * stops watching.
 */
export function watchActions(): () => void {
  const clicked = (event: MouseEvent): void => {
    const name = event.target instanceof Element ? controlName(event.target) : null;
    if (name) {
      noteAction("click", name);
    }
  };

  // A window that closes hands over what it noted last.
  const leaving = (): void => {
    void flushActions();
  };

  document.addEventListener("click", clicked, true);
  window.addEventListener("pagehide", leaving);
  const stopEdits = on<ArchiveChange>("desktop.archiveChanged", change => {
    noteAction("edit", `${change.action}: ${change.description ?? ""}`);
  });

  return () => {
    document.removeEventListener("click", clicked, true);
    window.removeEventListener("pagehide", leaving);
    stopEdits();
  };
}

function squeezed(text: string): string {
  return text.replace(/\s+/g, " ").trim().slice(0, TEXT_LIMIT);
}
