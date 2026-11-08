import { Annotation, EditorState, Facet, RangeSet, StateEffect, StateField, Transaction, type Extension } from '@codemirror/state';
import { Decoration, EditorView, GutterMarker, ViewPlugin, WidgetType, gutter, type DecorationSet, type ViewUpdate } from '@codemirror/view';
import { SearchQuery, setSearchQuery } from '@codemirror/search';
import type { SequenceFlow, SequenceFlowEdge, SequenceFlowLabel, SequenceSoundReference } from '../../shared/sequences';

// CodeMirror extension for one sequence of a file. Hides code outside the sequence's regions,
// blocks edits there, draws the control-flow gutter and adds label reference counts.

type Span = { from: number; to: number };
type Edge = SequenceFlowEdge & { from: number; to: number };
type Label = SequenceFlowLabel & { pos: number; end: number };
export interface LabelReferences { label: Label; sounds: SequenceSoundReference[]; commands: Edge[] }
interface FlowState {
  entire: boolean; regions: Span[]; hidden: DecorationSet; edges: Edge[]; labels: Label[];
  commandCount: number; totalCommands: number; active: number | null; valid: boolean;
  soundReferences: SequenceSoundReference[]; references: Map<string, LabelReferences>;
}
const callbacks = Facet.define<{ follow(from: number, to: number): void; blocked(): void; references?(symbol: string): void }>();
export const updateSequenceFlow = StateEffect.define<SequenceFlow>();
export const updateSequenceSoundReferences = StateEffect.define<SequenceSoundReference[]>();
export const showEntireSequenceFile = StateEffect.define<boolean>();
export const allowSequenceEdit = Annotation.define<boolean>();
const activateFlow = StateEffect.define<number | null>();
/** A label declaration line. Group 1 is the name. */
export const LABEL_LINE = /^\s*(?:::)?([^\s:;#,]+):/;
const lineAt = (state: EditorState, line: number) => state.doc.line(Math.max(1, Math.min(state.doc.lines, line)));

function hideOutside(regions: Span[], length: number): DecorationSet {
  const hidden = [];
  let pos = 0;
  for (const region of regions) {
    if (region.from > pos) hidden.push(Decoration.replace({ block: true }).range(pos, region.from));
    pos = region.to;
  }
  if (pos < length) hidden.push(Decoration.replace({ block: true }).range(pos, length));
  return Decoration.set(hidden);
}
function withFlow(state: EditorState, value: FlowState, flow: SequenceFlow): FlowState {
  const regions = flow.regions.map(([first, last]) => ({ from: lineAt(state, first).from,
    to: Math.min(state.doc.length, lineAt(state, last).to + 1) }));
  return { ...value, valid: true, regions, edges: flow.edges.map(edge => ({ ...edge, from: lineAt(state, edge.line).from, to: lineAt(state, edge.targetLine).from })),
    labels: flow.labels.map(label => {
      const line = lineAt(state, label.line);
      const declaration = LABEL_LINE.exec(line.text);
      return { ...label, pos: line.from, end: line.from + (declaration?.[0].length ?? line.length) };
    }),
    commandCount: flow.commandCount, totalCommands: flow.totalCommands, active: null };
}
function withReferences(value: FlowState): FlowState {
  const references = new Map<string, LabelReferences>();
  const byPosition = new Map<number, LabelReferences>();
  for (const label of value.labels) {
    const entry: LabelReferences = { label, sounds: [], commands: [] };
    references.set(label.symbol, entry); byPosition.set(label.pos, entry);
  }
  for (const sound of value.soundReferences) references.get(sound.symbol)?.sounds.push(sound);
  for (const edge of value.edges) {
    // An authored loop-end is a runtime back edge, not a label reference.
    if (edge.kind !== 'loop') byPosition.get(edge.to)?.commands.push(edge);
  }
  return { ...value, references };
}
class ReferenceHint extends WidgetType {
  readonly symbol: string;
  readonly count: number;
  constructor(symbol: string, count: number) { super(); this.symbol = symbol; this.count = count; }
  eq(other: ReferenceHint) { return this.symbol === other.symbol && this.count === other.count; }
  toDOM(view: EditorView) {
    const button = document.createElement('button');
    button.className = 'cm-label-references'; button.type = 'button';
    button.textContent = `${this.count} reference${this.count === 1 ? '' : 's'}`;
    button.setAttribute('aria-label', `${button.textContent} to ${this.symbol}`);
    button.title = 'Show archive sounds and sequence commands that use this label';
    button.addEventListener('mousedown', event => event.preventDefault());
    button.addEventListener('click', event => { event.stopPropagation(); view.state.facet(callbacks)[0]?.references?.(this.symbol); });
    return button;
  }
  ignoreEvent() { return true; }
}
function referenceHints(value: FlowState): DecorationSet {
  if (!value.valid) return Decoration.none;
  return Decoration.set([...value.references.values()].filter(({ label }) => value.entire || label.included).map(({ label, sounds, commands }) =>
    Decoration.widget({ widget: new ReferenceHint(label.symbol, sounds.length + commands.length), side: 1 }).range(label.end)), true);
}
export const sequenceFlowState = StateField.define<FlowState>({
  create: () => ({ entire: false, regions: [], hidden: Decoration.none, edges: [], labels: [], commandCount: 0, totalCommands: 0, active: null, valid: false, soundReferences: [], references: new Map() }),
  update(value, tr) {
    let rebuild = tr.docChanged;
    if (tr.docChanged) value = { ...value,
      regions: value.regions.map(region => ({ from: tr.changes.mapPos(region.from, -1), to: tr.changes.mapPos(region.to, 1) })),
      labels: value.labels.map(label => ({ ...label, pos: tr.changes.mapPos(label.pos, 1), end: tr.changes.mapPos(label.end, 1) })),
      // Old destinations must never remain clickable while source is incomplete.
      edges: [], active: null, valid: false,
    };
    for (const effect of tr.effects) {
      if (effect.is(updateSequenceFlow)) { value = withReferences(withFlow(tr.state, value, effect.value)); rebuild = true; }
      if (effect.is(updateSequenceSoundReferences)) value = withReferences({ ...value, soundReferences: effect.value });
      if (effect.is(showEntireSequenceFile)) { value = { ...value, entire: effect.value }; rebuild = true; }
      if (effect.is(activateFlow)) value = { ...value, active: effect.value };
    }
    return rebuild ? { ...value, hidden: value.entire || !value.regions.length ? Decoration.none : hideOutside(value.regions, tr.newDoc.length) } : value;
  },
  provide: field => [EditorView.decorations.from(field, value => value.hidden), EditorView.decorations.from(field, referenceHints), EditorView.atomicRanges.of(view => view.state.field(field).hidden)],
});

export function inSequenceView(state: EditorState, from: number, to = from) {
  const value = state.field(sequenceFlowState);
  if (value.entire || !value.regions.length) return true;
  let lo = 0, hi = value.regions.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (value.regions[mid]!.from <= from) lo = mid + 1; else hi = mid;
  }
  return lo > 0 && to <= value.regions[lo - 1]!.to;
}
const matchVisible = (_match: string, state: EditorState, from: number, to: number) => inSequenceView(state, from, to);

class FlowMarker extends GutterMarker {
  readonly edge?: Edge;
  constructor(edge?: Edge) { super(); this.edge = edge; }
  eq(other: FlowMarker) { return this.edge?.from === other.edge?.from && this.edge?.to === other.edge?.to && this.edge?.kind === other.edge?.kind && this.edge?.conditional === other.edge?.conditional; }
  toDOM(view: EditorView) {
    const element = document.createElement(this.edge ? 'button' : 'span');
    element.className = 'cm-flow-button';
    if (!this.edge) return element;
    const edge = this.edge;
    element.setAttribute('type', 'button');
    element.dataset.kind = edge.kind;
    const kind = edge.kind === 'track' ? `Open track ${edge.track}` : edge.kind === 'loop' ? 'Loop back' : edge.kind === 'call' ? 'Call' : 'Jump';
    element.title = `${edge.conditional ? 'Conditional ' : ''}${kind} → ${edge.target} (line ${edge.targetLine}). Click to follow.`;
    element.setAttribute('aria-label', `Follow ${edge.kind} to ${edge.target}`);
    const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    icon.setAttribute('viewBox', '0 0 16 16'); icon.setAttribute('aria-hidden', 'true');
    const path = document.createElementNS(icon.namespaceURI, 'path');
    path.setAttribute('d', 'M3 3v5a3 3 0 0 0 3 3h7m-3-3 3 3-3 3');
    path.setAttribute('fill', 'none'); path.setAttribute('stroke', 'currentColor');
    path.setAttribute('stroke-width', '1.4'); path.setAttribute('stroke-linecap', 'round'); path.setAttribute('stroke-linejoin', 'round');
    icon.append(path); element.append(icon);
    element.addEventListener('mousedown', event => event.preventDefault());
    element.addEventListener('click', () => view.state.facet(callbacks)[0]?.follow(edge.from, edge.to));
    element.addEventListener('mouseenter', () => view.dispatch({ effects: activateFlow.of(edge.from) }));
    element.addEventListener('mouseleave', () => view.dispatch({ effects: activateFlow.of(null) }));
    return element;
  }
}
const flowGutter = gutter({
  class: 'cm-flow-gutter', initialSpacer: () => new FlowMarker(),
  markers: view => RangeSet.of(view.state.field(sequenceFlowState).edges.filter(edge => inSequenceView(view.state, edge.from))
    .map(edge => new FlowMarker(edge).range(edge.from)), true),
});

// Draws at most six connections, only those touching the viewport. A long one stops at the
// viewport edge. Following it still uses the real target position, rendered or not.
const flowLines = ViewPlugin.fromClass(class {
  svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  destroyed = false;
  readonly view: EditorView;
  constructor(view: EditorView) {
    this.view = view;
    this.svg.classList.add('cm-flow-lines'); this.svg.setAttribute('aria-hidden', 'true');
    this.measure();
  }
  update(update: ViewUpdate) {
    if (update.docChanged || update.geometryChanged || update.viewportChanged || update.selectionSet || update.startState.field(sequenceFlowState) !== update.state.field(sequenceFlowState)) this.measure();
  }
  measure() {
    this.view.requestMeasure({ key: this,
      read: view => {
        const gutter = view.dom.querySelector<HTMLElement>('.cm-flow-gutter');
        if (!gutter || this.destroyed) return null;
        const bounds = gutter.getBoundingClientRect(), scroller = view.scrollDOM.getBoundingClientRect();
        const height = view.scrollDOM.clientHeight;
        const top = scroller.top - bounds.top;
        const state = view.state.field(sequenceFlowState);
        const cursor = view.state.doc.lineAt(view.state.selection.main.head).from;
        const visible = (pos: number) => view.visibleRanges.some(range => pos >= range.from && pos <= range.to);
        const candidates = state.edges.filter(edge => inSequenceView(view.state, edge.from) && (visible(edge.from) || visible(edge.to)));
        candidates.sort((a, b) => Number(b.from === state.active || b.from === cursor || b.to === cursor) - Number(a.from === state.active || a.from === cursor || a.to === cursor));
        const paths = candidates.slice(0, 6).map((edge, i) => {
          const y = (pos: number) => {
            const rect = view.coordsAtPos(pos);
            return rect ? Math.max(3, Math.min(height - 3, (rect.top + rect.bottom) / 2 - scroller.top)) : pos < view.viewport.from ? 3 : height - 3;
          };
          const start = y(edge.from), end = y(edge.to), x = 4 + i * 4;
          return { kind: edge.kind, conditional: edge.conditional,
            active: edge.from === state.active || edge.from === cursor || edge.to === cursor,
            d: `M31 ${start} H${x + 3} Q${x} ${start} ${x} ${start + (end > start ? 3 : -3)} V${end + (end > start ? -3 : 3)} Q${x} ${end} ${x + 3} ${end} H29 M26 ${end - 3} L30 ${end} L26 ${end + 3}` };
        });
        return { gutter, top, height, paths };
      },
      write: geometry => {
        if (!geometry || this.destroyed) return;
        // CodeMirror marks all gutters aria-hidden. This one has real navigation buttons.
        geometry.gutter.parentElement?.removeAttribute('aria-hidden');
        for (const sibling of geometry.gutter.parentElement?.children ?? []) {
          if (sibling !== geometry.gutter) sibling.setAttribute('aria-hidden', 'true');
        }
        geometry.gutter.setAttribute('role', 'group');
        geometry.gutter.setAttribute('aria-label', 'Sequence connections');
        if (this.svg.parentElement !== geometry.gutter) geometry.gutter.append(this.svg);
        this.svg.style.top = `${geometry.top}px`;
        this.svg.setAttribute('width', '36'); this.svg.setAttribute('height', String(geometry.height));
        this.svg.replaceChildren(...geometry.paths.map(connection => {
          const path = document.createElementNS(this.svg.namespaceURI, 'path');
          path.setAttribute('d', connection.d); path.setAttribute('class', `cm-flow-${connection.kind}${connection.active ? ' cm-flow-active' : ''}`);
          if (connection.conditional) path.setAttribute('stroke-dasharray', '3 3');
          return path;
        }));
      },
    });
  }
  destroy() { this.destroyed = true; this.svg.remove(); }
}, { eventHandlers: { scroll() { this.measure(); } } });

export function sequenceView(flow: SequenceFlow | null, entire: boolean, handlers: { follow(from: number, to: number): void; blocked(): void; references?(symbol: string): void }, soundReferences: SequenceSoundReference[] = []): Extension {
  return [sequenceFlowState.init(state => {
    let value = { entire, regions: [], hidden: Decoration.none, edges: [], labels: [], commandCount: 0, totalCommands: 0, active: null, valid: false, soundReferences, references: new Map() } as FlowState;
    if (flow) value = withReferences(withFlow(state, value, flow));
    value.hidden = entire || !value.regions.length ? Decoration.none : hideOutside(value.regions, state.doc.length);
    return value;
  }), callbacks.of(handlers), flowGutter, flowLines,
  EditorState.transactionFilter.of(tr => {
    if (!tr.docChanged || tr.annotation(allowSequenceEdit) || /^(undo|redo)$/.test(tr.annotation(Transaction.userEvent) ?? '')) return tr;
    let outside = false;
    tr.changes.iterChangedRanges((from, to) => { if (!inSequenceView(tr.startState, from, to)) outside = true; });
    if (!outside) return tr;
    queueMicrotask(() => tr.startState.facet(callbacks)[0]?.blocked());
    return [];
  }),
  EditorState.transactionExtender.of(tr => {
    const query = tr.effects.find(effect => effect.is(setSearchQuery));
    return query && query.value.test !== matchVisible ? { effects: setSearchQuery.of(new SearchQuery({ ...query.value, test: matchVisible })) } : null;
  }),
  EditorView.clipboardOutputFilter.of((text, state) => {
    if (state.field(sequenceFlowState).entire || state.selection.main.empty) return text;
    return state.selection.ranges.flatMap(selection => state.field(sequenceFlowState).regions.flatMap(region => {
      const from = Math.max(selection.from, region.from), to = Math.min(selection.to, region.to);
      return from < to ? [state.sliceDoc(from, to)] : [];
    })).join('\n');
  }),
  EditorView.baseTheme({
    '.cm-label-references': { marginLeft: '18px', marginRight: '10px', padding: '0 4px', border: 'none', borderRadius: '3px', background: 'transparent', color: '#9885ad', font: '10px -apple-system, BlinkMacSystemFont, sans-serif', verticalAlign: 'middle', cursor: 'pointer' },
    '.cm-label-references:hover, .cm-label-references:focus-visible': { color: '#d1b6ef', background: '#bca0e615', outline: '1px solid #bca0e635' },
    '.cm-flow-gutter': { position: 'relative', minWidth: '38px' },
    '.cm-flow-button': { display: 'inline-flex', position: 'relative', zIndex: '1', width: '16px', height: '16px', padding: '0', margin: '0 1px 0 22px', verticalAlign: 'middle', border: 'none', borderRadius: '3px', background: '#17141c', color: '#a992cf', cursor: 'pointer' },
    '.cm-flow-button svg': { width: '16px', height: '16px' },
    '.cm-flow-button:hover, .cm-flow-button:focus-visible': { background: '#c6b0e92b', outline: '1px solid #c6b0e9' },
    '.cm-flow-button[data-kind=call]': { color: '#dfb58f' },
    '.cm-flow-button[data-kind=track]': { color: '#94c8b0' },
    '.cm-flow-lines': { position: 'absolute', left: '0', pointerEvents: 'none', overflow: 'hidden' },
    '.cm-flow-lines path': { fill: 'none', stroke: '#ad91d4', strokeWidth: '1', opacity: '.3' },
    '.cm-flow-lines .cm-flow-call': { stroke: '#dfb58f' },
    '.cm-flow-lines .cm-flow-track': { stroke: '#94c8b0' },
    '.cm-flow-lines .cm-flow-active': { opacity: '1', strokeWidth: '1.5' },
  })];
}
