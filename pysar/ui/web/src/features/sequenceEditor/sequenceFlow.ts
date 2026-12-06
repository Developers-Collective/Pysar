// The CodeMirror state of one sequence in a file. The state maps the
// sequence's regions, control-flow edges and labels onto the editor's text.
// It hides the code outside the regions and puts a reference count after each
// label. sequenceView.ts builds the whole extension around it.

import { Annotation, EditorState, Facet, StateEffect, StateField } from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView, WidgetType } from "@codemirror/view";
import type {
  SequenceFlow,
  SequenceFlowEdge,
  SequenceFlowLabel,
  SequenceSoundReference,
} from "../../../shared/sequences";
import { REFERENCES_TITLE, referenceCount, referencesLabel } from "./editorWords";

export type Span = { from: number; to: number };

export type Edge = SequenceFlowEdge & { from: number; to: number };

export type Label = SequenceFlowLabel & { pos: number; end: number };

/**
 * A label and what refers to it: the sounds that start at the label and the
 * commands that lead to it.
 */
export interface LabelReferences {
  label: Label;
  sounds: SequenceSoundReference[];
  commands: Edge[];
}

/**
 * The sequence's regions, flow edges, labels and references. Each has its
 * position in the editor's text.
 */
export interface FlowState {
  /** Whether the whole file shows instead of the sequence alone. */
  entire: boolean;
  regions: Span[];
  hidden: DecorationSet;
  edges: Edge[];
  labels: Label[];
  commandCount: number;
  totalCommands: number;

  /** The start of the line whose flow button is hovered. */
  active: number | null;

  /** False from an edit until the host sends the edited text's flow. */
  valid: boolean;
  soundReferences: SequenceSoundReference[];
  references: Map<string, LabelReferences>;
}

interface SequenceCallbacks {
  follow(from: number, to: number): void;
  blocked(): void;
  references?(symbol: string): void;
}

export const callbacks = Facet.define<SequenceCallbacks>();

export const updateSequenceFlow = StateEffect.define<SequenceFlow>();

export const updateSequenceSoundReferences = StateEffect.define<SequenceSoundReference[]>();

export const showEntireSequenceFile = StateEffect.define<boolean>();

export const allowSequenceEdit = Annotation.define<boolean>();

export const activateFlow = StateEffect.define<number | null>();

/** A label declaration line. Group 1 is the name. */
export const LABEL_LINE = /^\s*(?:::)?([^\s:;#,]+):/;

export const lineAt = (state: EditorState, line: number) =>
  state.doc.line(Math.max(1, Math.min(state.doc.lines, line)));

export function hideOutside(regions: Span[], length: number): DecorationSet {
  const hidden = [];
  let pos = 0;
  for (const region of regions) {
    if (region.from > pos) {
      hidden.push(Decoration.replace({ block: true }).range(pos, region.from));
    }
    pos = region.to;
  }
  if (pos < length) {
    hidden.push(Decoration.replace({ block: true }).range(pos, length));
  }
  return Decoration.set(hidden);
}

export function withFlow(state: EditorState, value: FlowState, flow: SequenceFlow): FlowState {
  const regions = flow.regions.map(([first, last]) => ({
    from: lineAt(state, first).from,
    to: Math.min(state.doc.length, lineAt(state, last).to + 1),
  }));
  return {
    ...value,
    valid: true,
    regions,
    edges: flow.edges.map(edge => ({
      ...edge,
      from: lineAt(state, edge.line).from,
      to: lineAt(state, edge.targetLine).from,
    })),
    labels: flow.labels.map(label => {
      const line = lineAt(state, label.line);
      const declaration = LABEL_LINE.exec(line.text);
      return { ...label, pos: line.from, end: line.from + (declaration?.[0].length ?? line.length) };
    }),
    commandCount: flow.commandCount,
    totalCommands: flow.totalCommands,
    active: null,
  };
}

export function withReferences(value: FlowState): FlowState {
  const references = new Map<string, LabelReferences>();
  const byPosition = new Map<number, LabelReferences>();
  for (const label of value.labels) {
    const entry: LabelReferences = { label, sounds: [], commands: [] };
    references.set(label.symbol, entry);
    byPosition.set(label.pos, entry);
  }
  for (const sound of value.soundReferences) {
    references.get(sound.symbol)?.sounds.push(sound);
  }
  for (const edge of value.edges) {
    // An authored loop-end is a runtime back edge, not a label reference.
    if (edge.kind !== "loop") {
      byPosition.get(edge.to)?.commands.push(edge);
    }
  }
  return { ...value, references };
}

/** An inline reference count that opens the label's callers. */
export class ReferenceHint extends WidgetType {
  readonly symbol: string;
  readonly count: number;

  constructor(symbol: string, count: number) {
    super();
    this.symbol = symbol;
    this.count = count;
  }

  eq(other: ReferenceHint) {
    return this.symbol === other.symbol && this.count === other.count;
  }

  toDOM(view: EditorView) {
    const button = document.createElement("button");
    button.className = "cm-label-references";
    button.type = "button";
    button.textContent = referenceCount(this.count);
    button.setAttribute("aria-label", `${button.textContent}: ${referencesLabel(this.symbol)}`);
    button.title = REFERENCES_TITLE;
    button.addEventListener("mousedown", event => event.preventDefault());
    button.addEventListener("click", event => {
      event.stopPropagation();
      view.state.facet(callbacks)[0]?.references?.(this.symbol);
    });
    return button;
  }
  ignoreEvent() {
    return true;
  }
}

export function referenceHints(value: FlowState): DecorationSet {
  if (!value.valid) {
    return Decoration.none;
  }

  return Decoration.set(
    [...value.references.values()]
      .filter(({ label }) => value.entire || label.included)
      .map(({ label, sounds, commands }) =>
        Decoration.widget({
          widget: new ReferenceHint(label.symbol, sounds.length + commands.length),
          side: 1,
        }).range(label.end),
      ),
    true,
  );
}

export const sequenceFlowState = StateField.define<FlowState>({
  create: () => ({
    entire: false,
    regions: [],
    hidden: Decoration.none,
    edges: [],
    labels: [],
    commandCount: 0,
    totalCommands: 0,
    active: null,
    valid: false,
    soundReferences: [],
    references: new Map(),
  }),
  update(value, tr) {
    let rebuild = tr.docChanged;
    if (tr.docChanged) {
      value = {
        ...value,
        regions: value.regions.map(region => ({
          from: tr.changes.mapPos(region.from, -1),
          to: tr.changes.mapPos(region.to, 1),
        })),
        labels: value.labels.map(label => ({
          ...label,
          pos: tr.changes.mapPos(label.pos, 1),
          end: tr.changes.mapPos(label.end, 1),
        })),
        // Drop the flow edges until the edited text is checked again. Their
        // destinations may be wrong now, and a click must never jump there.
        edges: [],
        active: null,
        valid: false,
      };
    }
    for (const effect of tr.effects) {
      if (effect.is(updateSequenceFlow)) {
        value = withReferences(withFlow(tr.state, value, effect.value));
        rebuild = true;
      }
      if (effect.is(updateSequenceSoundReferences)) {
        value = withReferences({
          ...value,
          soundReferences: effect.value,
        });
      }
      if (effect.is(showEntireSequenceFile)) {
        value = { ...value, entire: effect.value };
        rebuild = true;
      }
      if (effect.is(activateFlow)) {
        value = { ...value, active: effect.value };
      }
    }
    return rebuild
      ? {
          ...value,
          hidden:
            value.entire || !value.regions.length ? Decoration.none : hideOutside(value.regions, tr.newDoc.length),
        }
      : value;
  },
  provide: field => [
    EditorView.decorations.from(field, value => value.hidden),
    EditorView.decorations.from(field, referenceHints),
    EditorView.atomicRanges.of(view => view.state.field(field).hidden),
  ],
});

export function inSequenceView(state: EditorState, from: number, to = from) {
  const value = state.field(sequenceFlowState);
  if (value.entire || !value.regions.length) {
    return true;
  }

  let lo = 0;
  let hi = value.regions.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (value.regions[mid]!.from <= from) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }
  return lo > 0 && to <= value.regions[lo - 1]!.to;
}
