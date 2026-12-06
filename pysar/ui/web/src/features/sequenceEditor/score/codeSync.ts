// CodeMirror decorations that mirror the score in the code. They mark selected
// and sounding lines, the track color gutter, lines changed since the last
// apply and inline diagnostics.
//
// All line numbers are for the current text. The score counts lines of the
// text it was built from, so the editor maps the score's lines to the current
// text before it dispatches them.

import { type EditorState, type Extension, type Range, RangeSet, StateEffect, StateField } from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView, GutterMarker, gutter, WidgetType } from "@codemirror/view";
import { trackChannels } from "../trackColors";

/** Maps a line number to the track whose color the line takes. */
export type TrackLines = Map<number, number>;
export const setSelectedLines = StateEffect.define<TrackLines>();
export const setSoundingLines = StateEffect.define<TrackLines>();
export const setLineTracks = StateEffect.define<Map<number, number[]>>();
export const setChangedLines = StateEffect.define<{ changed: Set<number>; removed: Set<number> }>();
export const flashLines = StateEffect.define<TrackLines>();

interface InlineDiagnostic {
  line: number;
  message: string;
  severity: "error" | "warning";
}

export const setInlineDiagnostics = StateEffect.define<InlineDiagnostic[]>();

const lineAt = (state: EditorState, line: number) =>
  line >= 1 && line <= state.doc.lines ? state.doc.line(line) : null;

function lineDecorations(state: EditorState, lines: TrackLines, kind: string): DecorationSet {
  const ranges: Range<Decoration>[] = [];
  for (const [number, track] of [...lines].sort((a, b) => a[0] - b[0])) {
    const line = lineAt(state, number);
    if (line) {
      ranges.push(Decoration.line({ class: `cm-score-${kind} cm-t${track % 16}` }).range(line.from));
    }
  }
  return Decoration.set(ranges, true);
}

/**
 * A state field of line decorations with the class `cm-score-<kind>`.
 *
 * Each `effect` replaces the whole set. Edits to the text move the
 * decorations along with their lines.
 */
function linesField(effect: typeof setSelectedLines, kind: string) {
  return StateField.define<DecorationSet>({
    create: () => Decoration.none,
    update(value, tr) {
      value = value.map(tr.changes);
      for (const each of tr.effects) {
        if (each.is(effect)) {
          value = lineDecorations(tr.state, each.value, kind);
        }
      }
      return value;
    },
    provide: field => EditorView.decorations.from(field),
  });
}
const selectedField = linesField(setSelectedLines, "selected");
const soundingField = linesField(setSoundingLines, "sounding");
const flashField = linesField(flashLines, "flash");

class TrackMarker extends GutterMarker {
  readonly tracks: number[];
  constructor(tracks: number[]) {
    super();
    this.tracks = tracks;
  }
  eq(other: TrackMarker) {
    return other.tracks.join() === this.tracks.join();
  }
  toDOM() {
    const element = document.createElement("span");
    element.className = `cm-track-mark cm-t${this.tracks[0]! % 16}${this.tracks.length > 1 ? " cm-track-shared" : ""}`;
    return element;
  }
}
class ChangeMarker extends GutterMarker {
  readonly removed: boolean;
  constructor(removed: boolean) {
    super();
    this.removed = removed;
  }
  eq(other: ChangeMarker) {
    return other.removed === this.removed;
  }
  toDOM() {
    const element = document.createElement("span");
    element.className = this.removed ? "cm-change-mark cm-change-removed" : "cm-change-mark";
    return element;
  }
}

const trackMarkers = StateField.define<RangeSet<GutterMarker>>({
  create: () => RangeSet.empty,
  update(value, tr) {
    value = value.map(tr.changes);
    for (const effect of tr.effects) {
      if (effect.is(setLineTracks)) {
        const markers: Range<GutterMarker>[] = [];
        for (const [number, tracks] of [...effect.value].sort((a, b) => a[0] - b[0])) {
          const line = lineAt(tr.state, number);
          if (line && tracks.length) {
            markers.push(new TrackMarker(tracks).range(line.from));
          }
        }
        value = RangeSet.of(markers, true);
      }
    }
    return value;
  },
});
const changeMarkers = StateField.define<RangeSet<GutterMarker>>({
  create: () => RangeSet.empty,
  update(value, tr) {
    value = value.map(tr.changes);
    for (const effect of tr.effects) {
      if (effect.is(setChangedLines)) {
        const markers: Range<GutterMarker>[] = [];
        const lines = new Map<number, boolean>();
        for (const line of effect.value.changed) {
          lines.set(line, false);
        }
        for (const line of effect.value.removed) {
          if (!lines.has(line)) {
            lines.set(line, true);
          }
        }
        for (const [number, removed] of [...lines].sort((a, b) => a[0] - b[0])) {
          const line = lineAt(tr.state, number);
          if (line) {
            markers.push(new ChangeMarker(removed).range(line.from));
          }
        }
        value = RangeSet.of(markers, true);
      }
    }
    return value;
  },
});

class DiagnosticWidget extends WidgetType {
  readonly message: string;
  readonly severity: string;
  constructor(message: string, severity: string) {
    super();
    this.message = message;
    this.severity = severity;
  }
  eq(other: DiagnosticWidget) {
    return other.message === this.message && other.severity === this.severity;
  }
  toDOM() {
    const element = document.createElement("span");
    element.className = `cm-inline-diagnostic cm-inline-${this.severity}`;
    element.textContent = this.message;
    element.title = this.message;
    return element;
  }
  ignoreEvent() {
    return false;
  }
}
const inlineDiagnostics = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(value, tr) {
    value = value.map(tr.changes);
    for (const effect of tr.effects) {
      if (effect.is(setInlineDiagnostics)) {
        // A line shows only its first message. That message is the one that
        // stopped the compiler.
        const seen = new Set<number>();
        const ranges: Range<Decoration>[] = [];
        for (const each of [...effect.value].sort((a, b) => a.line - b.line)) {
          const line = lineAt(tr.state, each.line);
          if (!line || seen.has(each.line)) {
            continue;
          }

          seen.add(each.line);
          ranges.push(
            Decoration.widget({
              widget: new DiagnosticWidget(each.message, each.severity),
              side: 1,
            }).range(line.to),
          );
        }
        value = Decoration.set(ranges, true);
      }
    }
    return value;
  },
  provide: field => EditorView.decorations.from(field),
});

const trackClasses = Object.fromEntries(
  Array.from({ length: 16 }, (_, track) => [`.cm-t${track}`, { "--t": trackChannels(track) }]),
);

export function scoreSync(): Extension {
  return [
    selectedField,
    soundingField,
    flashField,
    inlineDiagnostics,
    trackMarkers,
    changeMarkers,
    gutter({
      class: "cm-track-gutter",
      markers: view => view.state.field(trackMarkers),
      initialSpacer: () => new TrackMarker([0]),
    }),
    gutter({
      class: "cm-change-gutter",
      markers: view => view.state.field(changeMarkers),
      initialSpacer: () => new ChangeMarker(false),
    }),
    EditorView.baseTheme({
      ...trackClasses,
      ".cm-track-gutter": { width: "5px" },
      ".cm-track-gutter .cm-gutterElement": { display: "flex", justifyContent: "center" },
      ".cm-track-mark": {
        display: "block",
        width: "3px",
        height: "100%",
        borderRadius: "1px",
        background: "rgb(var(--t) / 55%)",
      },
      ".cm-track-mark.cm-track-shared": {
        background: "repeating-linear-gradient(180deg, rgb(var(--t) / 55%) 0 3px, transparent 3px 5px)",
      },
      ".cm-change-gutter": { width: "4px" },
      ".cm-change-mark": {
        display: "block",
        width: "2px",
        height: "100%",
        marginLeft: "1px",
        background: "var(--shell-dirty)",
      },
      ".cm-change-mark.cm-change-removed": {
        height: "0",
        marginTop: "-3px",
        borderLeft: "3px solid var(--shell-dirty)",
        borderTop: "3px solid transparent",
        borderBottom: "3px solid transparent",
        background: "none",
        width: "0",
      },
      ".cm-line.cm-score-sounding": {
        backgroundColor: "rgb(var(--t) / 9%)",
        transition: "background-color 120ms ease-out",
      },
      ".cm-line.cm-score-selected": {
        backgroundColor: "rgb(var(--t) / 15%)",
        boxShadow: "inset 2px 0 rgb(var(--t))",
      },
      ".cm-line.cm-score-flash": { animation: "cm-score-flash 1.1s ease-out" },
      "@keyframes cm-score-flash": {
        from: { backgroundColor: "rgb(var(--t) / 34%)" },
        to: { backgroundColor: "rgb(var(--t) / 0%)" },
      },
      "@media (prefers-reduced-motion: reduce)": {
        ".cm-line.cm-score-flash": { animation: "none" },
        ".cm-line.cm-score-sounding": { transition: "none" },
      },
      ".cm-inline-diagnostic": {
        marginLeft: "22px",
        padding: "0 7px",
        borderRadius: "4px",
        font: "10.5px var(--font-ui, system-ui), sans-serif",
        verticalAlign: "1px",
        whiteSpace: "nowrap",
      },
      ".cm-inline-error": { color: "var(--error-text)", background: "rgb(var(--error-rgb) / 10%)" },
      ".cm-inline-warning": { color: "rgb(var(--warning-rgb))", background: "rgb(var(--warning-rgb) / 10%)" },
    }),
  ];
}
