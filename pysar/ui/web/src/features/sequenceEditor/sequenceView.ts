import { SearchQuery, setSearchQuery } from "@codemirror/search";
import { EditorState, type Extension, Transaction } from "@codemirror/state";
import { Decoration, EditorView } from "@codemirror/view";
import type { SequenceFlow, SequenceSoundReference } from "../../../shared/sequences";
import { flowGutter, flowLines } from "./sequenceDecorations";
import {
  allowSequenceEdit,
  callbacks,
  type FlowState,
  hideOutside,
  inSequenceView,
  sequenceFlowState,
  withFlow,
  withReferences,
} from "./sequenceFlow";

const matchVisible = (_match: string, state: EditorState, from: number, to: number) => inSequenceView(state, from, to);

/**
 * The CodeMirror extension that shows one sequence of a file.
 *
 * Unless entire is true, the editor hides the code outside the sequence's
 * regions and refuses edits there. A refused edit calls handlers.blocked().
 * Search and copy then see only the code of the sequence.
 */
export function sequenceView(
  flow: SequenceFlow | null,
  entire: boolean,
  handlers: {
    follow(from: number, to: number): void;
    blocked(): void;
    references?(symbol: string): void;
  },
  soundReferences: SequenceSoundReference[] = [],
): Extension {
  return [
    sequenceFlowState.init(state => {
      let value = {
        entire,
        regions: [],
        hidden: Decoration.none,
        edges: [],
        labels: [],
        commandCount: 0,
        totalCommands: 0,
        active: null,
        valid: false,
        soundReferences,
        references: new Map(),
      } as FlowState;
      if (flow) {
        value = withReferences(withFlow(state, value, flow));
      }
      value.hidden = entire || !value.regions.length ? Decoration.none : hideOutside(value.regions, state.doc.length);
      return value;
    }),
    callbacks.of(handlers),
    flowGutter,
    flowLines,
    EditorState.transactionFilter.of(tr => {
      // Undo and redo pass too. They may take back an allowed edit outside
      // the sequence, like reverting the draft to the archive's text.
      if (
        !tr.docChanged ||
        tr.annotation(allowSequenceEdit) ||
        /^(undo|redo)$/.test(tr.annotation(Transaction.userEvent) ?? "")
      ) {
        return tr;
      }

      let outside = false;
      tr.changes.iterChangedRanges((from, to) => {
        if (!inSequenceView(tr.startState, from, to)) {
          outside = true;
        }
      });
      if (!outside) {
        return tr;
      }

      queueMicrotask(() => tr.startState.facet(callbacks)[0]?.blocked());
      return [];
    }),
    EditorState.transactionExtender.of(tr => {
      const query = tr.effects.find(effect => effect.is(setSearchQuery));
      return query && query.value.test !== matchVisible
        ? {
            effects: setSearchQuery.of(
              new SearchQuery({
                ...query.value,
                test: matchVisible,
              }),
            ),
          }
        : null;
    }),
    EditorView.clipboardOutputFilter.of((text, state) => {
      if (state.field(sequenceFlowState).entire || state.selection.main.empty) {
        return text;
      }

      return state.selection.ranges
        .flatMap(selection =>
          state.field(sequenceFlowState).regions.flatMap(region => {
            const from = Math.max(selection.from, region.from);
            const to = Math.min(selection.to, region.to);
            return from < to ? [state.sliceDoc(from, to)] : [];
          }),
        )
        .join("\n");
    }),
    EditorView.baseTheme({
      ".cm-label-references": {
        marginLeft: "18px",
        marginRight: "10px",
        padding: "0 4px",
        border: "none",
        borderRadius: "3px",
        background: "transparent",
        color: "var(--shell-search-muted)",
        font: "10px -apple-system, BlinkMacSystemFont, sans-serif",
        verticalAlign: "middle",
        cursor: "pointer",
      },
      ".cm-label-references:hover, .cm-label-references:focus-visible": {
        color: "var(--accent-text)",
        background: "rgb(var(--accent-rgb) / 8%)",
        outline: "1px solid rgb(var(--accent-rgb) / 21%)",
      },
      ".cm-flow-gutter": { position: "relative", minWidth: "38px" },
      ".cm-flow-button": {
        display: "inline-flex",
        position: "relative",
        zIndex: "1",
        width: "16px",
        height: "16px",
        padding: "0",
        margin: "0 1px 0 22px",
        verticalAlign: "middle",
        border: "none",
        borderRadius: "3px",
        background: "var(--shell-background)",
        color: "var(--flow-branch)",
        cursor: "pointer",
      },
      ".cm-flow-button svg": { width: "16px", height: "16px" },
      ".cm-flow-button:hover, .cm-flow-button:focus-visible": {
        background: "rgb(var(--accent-rgb) / 17%)",
        outline: "1px solid rgb(var(--accent-rgb))",
      },
      ".cm-flow-button[data-kind=call]": { color: "var(--flow-call)" },
      ".cm-flow-button[data-kind=track]": { color: "var(--flow-track)" },
      ".cm-flow-lines": { position: "absolute", left: "0", pointerEvents: "none", overflow: "hidden" },
      ".cm-flow-lines path": { fill: "none", stroke: "var(--flow-branch)", strokeWidth: "1", opacity: ".3" },
      ".cm-flow-lines .cm-flow-call": { stroke: "var(--flow-call)" },
      ".cm-flow-lines .cm-flow-track": { stroke: "var(--flow-track)" },
      ".cm-flow-lines .cm-flow-active": { opacity: "1", strokeWidth: "1.5" },
    }),
  ];
}
