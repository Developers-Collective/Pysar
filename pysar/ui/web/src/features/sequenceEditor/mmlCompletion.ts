// Autocomplete from the host's vocabulary for the platform's MML. The list
// offers commands at the start of a line and labels where a jump, call or
// open_track expects one. Ctrl+Space opens the list by hand.

import { type EditorState, type Extension, Prec, StateEffect, StateField } from "@codemirror/state";
import { EditorView, keymap, showTooltip, type Tooltip } from "@codemirror/view";
import type { SequenceVocabulary } from "../../../shared/sequences";

interface Option {
  label: string;
  detail: string;
  insert: string;
}
interface Completion {
  from: number;
  to: number;
  options: Option[];
  selected: number;
}

const MAX_OPTIONS = 8;
const setCompletion = StateEffect.define<Completion | null>();
const COMMENT = /;|(?:^|\s)#/;
const JUMP = /^\s*(?:(?:jump|call)(?:_if)?\s+|open_?track(?:_if)?\s+[^,\s]+\s*,\s*)$/i;

// The argument names in a vocabulary that take a label. A JaiSeq label can
// point at code, a jump table or data.
const LABELS = new Set(["label", "table", "data"]);
const ARGUMENT = /^\s*([\w.]+)\s+((?:[^,;]*,)*)\s*$/;

/**
 * Whether the argument being typed takes a label. start is the line's text up
 * to that argument, like "jump " or "open_track 1, ".
 *
 * This also knows the label arguments of the vocabulary's commands. One is
 * the second argument of JaiSeq's jmp_f.
 */
export function takesLabel(vocabulary: SequenceVocabulary, start: string): boolean {
  if (JUMP.test(start)) {
    return true;
  }

  const found = ARGUMENT.exec(start);
  if (!found) {
    return false;
  }

  const name = vocabulary.aliases[found[1]!.toLowerCase()] ?? found[1]!.toLowerCase();
  const word = vocabulary.commands.find(item => item.name === name);
  if (!word) {
    return false;
  }

  const index = (found[2]!.match(/,/g) ?? []).length;

  // Every entry of a table is a label.
  const argument = name === "table" ? "label" : word.arguments[index];
  return argument !== undefined && LABELS.has(argument);
}

function commands(vocabulary: SequenceVocabulary): Option[] {
  const hint = (name: string) => {
    const word = vocabulary.commands.find(item => item.name === name);
    return word
      ? { detail: word.arguments.join(", "), insert: `${name}${word.arguments.length ? " " : ""}` }
      : {
          detail: "",
          insert: name,
        };
  };
  return [
    ...vocabulary.commands.map(word => ({ label: word.name, ...hint(word.name) })),
    ...Object.entries(vocabulary.aliases).map(([alias, name]) => ({
      label: alias,
      detail: `= ${name}`,
      insert: hint(name).insert.replace(name, alias),
    })),
  ];
}

function complete(
  state: EditorState,
  all: Option[],
  labels: (state: EditorState) => string[],
  explicit: boolean,
  vocabulary: SequenceVocabulary,
): Completion | null {
  const range = state.selection.main;
  if (!range.empty) {
    return null;
  }

  const line = state.doc.lineAt(range.head);
  const before = line.text.slice(0, range.head - line.from);
  if (COMMENT.test(before) || /^[\w.]/.test(line.text.slice(range.head - line.from))) {
    return null;
  }

  const word = /[\w.]*$/.exec(before)![0];
  const start = before.slice(0, before.length - word.length);
  let options: Option[];
  if (!start.trim()) {
    if (!word && !explicit) {
      return null;
    }

    const typed = word.toLowerCase();

    // Once a command is typed in full, Enter starts a new line even if a longer
    // command shares the prefix.
    if (!explicit && all.some(option => option.label === typed)) {
      return null;
    }

    options = all.filter(option => option.label.startsWith(typed) && option.label !== typed);
  } else if (takesLabel(vocabulary, start)) {
    options = [...new Set(labels(state))]
      .filter(name => name.startsWith(word) && name !== word)
      .map(name => ({
        label: name,
        detail: "label",
        insert: name,
      }));
  } else {
    return null;
  }

  return options.length
    ? {
        from: range.head - word.length,
        to: range.head,
        options: options.slice(0, MAX_OPTIONS),
        selected: 0,
      }
    : null;
}

export function mmlCompletion(
  vocabulary: SequenceVocabulary | undefined,
  labels: (state: EditorState) => string[],
): Extension {
  if (!vocabulary) {
    return [];
  }

  const all = commands(vocabulary).sort((a, b) => a.label.localeCompare(b.label));
  const field = StateField.define<Completion | null>({
    create: () => null,
    update(value, tr) {
      for (const effect of tr.effects) {
        if (effect.is(setCompletion)) {
          return effect.value;
        }
      }

      // Typing opens or updates the list. Deleting only updates an open one.
      if (tr.docChanged && (tr.isUserEvent("input.type") || (value && tr.isUserEvent("delete")))) {
        return complete(tr.state, all, labels, false, vocabulary);
      }

      return tr.docChanged || tr.selection ? null : value;
    },
    provide: completion =>
      showTooltip.computeN([completion], state => {
        const value = state.field(completion);
        return value ? [tooltip(value)] : [];
      }),
  });
  function accept(view: EditorView, index?: number) {
    const value = view.state.field(field);
    if (!value) {
      return false;
    }

    const option = value.options[index ?? value.selected]!;
    view.dispatch({
      changes: { from: value.from, to: value.to, insert: option.insert },
      selection: { anchor: value.from + option.insert.length },
      effects: setCompletion.of(null),
      userEvent: "input.complete",
    });
    return true;
  }
  function move(view: EditorView, by: number) {
    const value = view.state.field(field);
    if (!value) {
      return false;
    }

    const selected = (value.selected + by + value.options.length) % value.options.length;
    view.dispatch({ effects: setCompletion.of({ ...value, selected }) });
    return true;
  }
  function tooltip(value: Completion): Tooltip {
    return {
      pos: value.from,
      above: false,
      create(view) {
        const dom = document.createElement("ul");
        dom.className = "cm-mml-completion";
        dom.setAttribute("role", "listbox");
        dom.setAttribute("aria-label", "Completions");
        value.options.forEach((option, index) => {
          const item = document.createElement("li");
          item.setAttribute("role", "option");
          item.setAttribute("aria-selected", String(index === value.selected));
          const label = document.createElement("span");
          label.textContent = option.label;
          const detail = document.createElement("small");
          detail.textContent = option.detail;
          item.append(label, detail);

          // preventDefault keeps focus in the editor.
          item.addEventListener("mousedown", event => {
            event.preventDefault();
            accept(view, index);
          });
          dom.append(item);
        });
        return { dom };
      },
    };
  }
  return [
    field,
    Prec.highest(
      keymap.of([
        { key: "ArrowDown", run: view => move(view, 1) },
        { key: "ArrowUp", run: view => move(view, -1) },
        { key: "Enter", run: view => accept(view) },
        { key: "Tab", run: view => accept(view) },
        {
          key: "Escape",
          run: view => {
            if (!view.state.field(field)) {
              return false;
            }

            view.dispatch({ effects: setCompletion.of(null) });
            return true;
          },
        },
        {
          key: "Ctrl-Space",
          run: view => {
            const value = complete(view.state, all, labels, true, vocabulary);
            if (value) {
              view.dispatch({ effects: setCompletion.of(value) });
            }
            return true;
          },
        },
      ]),
    ),
    EditorView.baseTheme({
      ".cm-tooltip:has(> .cm-mml-completion)": { padding: "0" },
      ".cm-mml-completion": {
        listStyle: "none",
        margin: "0",
        padding: "3px",
        minWidth: "180px",
        maxWidth: "360px",
        font: "11px var(--font-mono)",
      },
      ".cm-mml-completion li": {
        display: "flex",
        justifyContent: "space-between",
        gap: "14px",
        padding: "3px 7px",
        borderRadius: "4px",
        cursor: "pointer",
        whiteSpace: "nowrap",
      },
      ".cm-mml-completion li[aria-selected=true]": {
        background: "rgb(var(--accent-rgb) / 19%)",
        color: "var(--accent-text)",
      },
      ".cm-mml-completion small": {
        color: "var(--shell-search-muted)",
        overflow: "hidden",
        textOverflow: "ellipsis",
      },
    }),
  ];
}
