import { RangeSet } from "@codemirror/state";
import { EditorView, GutterMarker, gutter, ViewPlugin, type ViewUpdate } from "@codemirror/view";
import { flowTargetTitle } from "./editorWords";
import { activateFlow, callbacks, type Edge, inSequenceView, sequenceFlowState } from "./sequenceFlow";

/**
 * A gutter button that follows a jump, call, loop or opened track to its
 * target. A marker without an edge is the gutter's empty spacer.
 */
export class FlowMarker extends GutterMarker {
  readonly edge?: Edge;
  constructor(edge?: Edge) {
    super();
    this.edge = edge;
  }
  eq(other: FlowMarker) {
    return (
      this.edge?.from === other.edge?.from &&
      this.edge?.to === other.edge?.to &&
      this.edge?.kind === other.edge?.kind &&
      this.edge?.conditional === other.edge?.conditional
    );
  }
  toDOM(view: EditorView) {
    const element = document.createElement(this.edge ? "button" : "span");
    element.className = "cm-flow-button";
    if (!this.edge) {
      return element;
    }

    const edge = this.edge;
    element.setAttribute("type", "button");
    element.dataset.kind = edge.kind;
    const kind =
      edge.kind === "track"
        ? `Open track ${edge.track}`
        : edge.kind === "loop"
          ? "Loop back"
          : edge.kind === "call"
            ? "Call"
            : "Jump";
    element.title = flowTargetTitle(edge.conditional ? "Conditional " : "", kind, edge.target, edge.targetLine);
    element.setAttribute("aria-label", `Follow ${edge.kind} to ${edge.target}`);
    const icon = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    icon.setAttribute("viewBox", "0 0 16 16");
    icon.setAttribute("aria-hidden", "true");
    const path = document.createElementNS(icon.namespaceURI, "path");
    path.setAttribute("d", "M3 3v5a3 3 0 0 0 3 3h7m-3-3 3 3-3 3");
    path.setAttribute("fill", "none");
    path.setAttribute("stroke", "currentColor");
    path.setAttribute("stroke-width", "1.4");
    path.setAttribute("stroke-linecap", "round");
    path.setAttribute("stroke-linejoin", "round");
    icon.append(path);
    element.append(icon);
    element.addEventListener("mousedown", event => event.preventDefault());
    element.addEventListener("click", () => view.state.facet(callbacks)[0]?.follow(edge.from, edge.to));
    element.addEventListener("mouseenter", () => view.dispatch({ effects: activateFlow.of(edge.from) }));
    element.addEventListener("mouseleave", () => view.dispatch({ effects: activateFlow.of(null) }));
    return element;
  }
}

export const flowGutter = gutter({
  class: "cm-flow-gutter",
  initialSpacer: () => new FlowMarker(),
  markers: view =>
    RangeSet.of(
      view.state
        .field(sequenceFlowState)
        .edges.filter(edge => inSequenceView(view.state, edge.from))
        .map(edge => new FlowMarker(edge).range(edge.from)),
      true,
    ),
});

// The lines in the flow gutter from a command to its target. At most six lines
// show, and only lines with an end in the viewport. Lines at the cursor or
// under the pointer come first. A line to a target outside the viewport stops
// at the viewport's edge. Following that line still goes to the real target.
export const flowLines = ViewPlugin.fromClass(
  class {
    svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    destroyed = false;
    readonly view: EditorView;
    constructor(view: EditorView) {
      this.view = view;
      this.svg.classList.add("cm-flow-lines");
      this.svg.setAttribute("aria-hidden", "true");
      this.measure();
    }
    update(update: ViewUpdate) {
      if (
        update.docChanged ||
        update.geometryChanged ||
        update.viewportChanged ||
        update.selectionSet ||
        update.startState.field(sequenceFlowState) !== update.state.field(sequenceFlowState)
      ) {
        this.measure();
      }
    }
    measure() {
      this.view.requestMeasure({
        key: this,
        read: view => {
          const gutter = view.dom.querySelector<HTMLElement>(".cm-flow-gutter");
          if (!gutter || this.destroyed) {
            return null;
          }

          const bounds = gutter.getBoundingClientRect();
          const scroller = view.scrollDOM.getBoundingClientRect();
          const height = view.scrollDOM.clientHeight;
          const top = scroller.top - bounds.top;
          const state = view.state.field(sequenceFlowState);
          const cursor = view.state.doc.lineAt(view.state.selection.main.head).from;
          const visible = (pos: number) => view.visibleRanges.some(range => pos >= range.from && pos <= range.to);
          const candidates = state.edges.filter(
            edge => inSequenceView(view.state, edge.from) && (visible(edge.from) || visible(edge.to)),
          );
          candidates.sort(
            (a, b) =>
              Number(b.from === state.active || b.from === cursor || b.to === cursor) -
              Number(a.from === state.active || a.from === cursor || a.to === cursor),
          );
          const paths = candidates.slice(0, 6).map((edge, i) => {
            const y = (pos: number) => {
              const rect = view.coordsAtPos(pos);
              return rect
                ? Math.max(3, Math.min(height - 3, (rect.top + rect.bottom) / 2 - scroller.top))
                : pos < view.viewport.from
                  ? 3
                  : height - 3;
            };
            const start = y(edge.from);
            const end = y(edge.to);
            const x = 4 + i * 4;
            return {
              kind: edge.kind,
              conditional: edge.conditional,
              active: edge.from === state.active || edge.from === cursor || edge.to === cursor,
              d:
                "M31 " +
                start +
                " H" +
                (x + 3) +
                " Q" +
                x +
                " " +
                start +
                " " +
                x +
                " " +
                (start + (end > start ? 3 : -3)) +
                " V" +
                (end + (end > start ? -3 : 3)) +
                " Q" +
                x +
                " " +
                end +
                " " +
                (x + 3) +
                " " +
                end +
                " H29 M26 " +
                (end - 3) +
                " L30 " +
                end +
                " L26 " +
                (end + 3),
            };
          });
          return { gutter, top, height, paths };
        },
        write: geometry => {
          if (!geometry || this.destroyed) {
            return;
          }

          // CodeMirror marks all gutters aria-hidden. This one has real
          // navigation buttons.
          geometry.gutter.parentElement?.removeAttribute("aria-hidden");
          for (const sibling of geometry.gutter.parentElement?.children ?? []) {
            if (sibling !== geometry.gutter) {
              sibling.setAttribute("aria-hidden", "true");
            }
          }
          geometry.gutter.setAttribute("role", "group");
          geometry.gutter.setAttribute("aria-label", "Sequence connections");
          if (this.svg.parentElement !== geometry.gutter) {
            geometry.gutter.append(this.svg);
          }
          this.svg.style.top = `${geometry.top}px`;
          this.svg.setAttribute("width", "36");
          this.svg.setAttribute("height", String(geometry.height));
          this.svg.replaceChildren(
            ...geometry.paths.map(connection => {
              const path = document.createElementNS(this.svg.namespaceURI, "path");
              path.setAttribute("d", connection.d);
              path.setAttribute("class", `cm-flow-${connection.kind}${connection.active ? " cm-flow-active" : ""}`);
              if (connection.conditional) {
                path.setAttribute("stroke-dasharray", "3 3");
              }
              return path;
            }),
          );
        },
      });
    }
    destroy() {
      this.destroyed = true;
      this.svg.remove();
    }
  },
  {
    eventHandlers: {
      scroll() {
        this.measure();
      },
    },
  },
);
