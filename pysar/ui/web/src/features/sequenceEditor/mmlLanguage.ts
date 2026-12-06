// The MML language of the code editor: highlighting, folding at labels and
// the theme. SEQ_FLOW holds SEQ's control-flow commands. JaiSeq vocabularies
// bring their own list (SequenceVocabulary.flow).
import { foldGutter, foldService, HighlightStyle, StreamLanguage, syntaxHighlighting } from "@codemirror/language";
import { EditorView } from "@codemirror/view";
import { tags } from "@lezer/highlight";
import { FOLD_TITLE, UNFOLD_TITLE } from "./editorWords";

const SEQ_FLOW = /\b(?:jump|call|ret|fin|open_?track|alloc_?track|loop_start|loop_end)(?:_if)?\b/;
const escaped = (word: string) => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Syntax highlighting for a vocabulary's MML: SEQ by default, or JaiSeq with
 * its own flow words.
 *
 * JaiSeq registers (r4) and trailing options (voice 2, tie) highlight as names.
 */
export function mmlLanguageOf(vocabulary?: { flow?: string[] } | null) {
  const words = vocabulary?.flow;
  const flow = words?.length ? new RegExp(`\\b(?:${words.map(escaped).join("|")})\\b`) : SEQ_FLOW;
  return StreamLanguage.define({
    token(stream) {
      if (stream.eatSpace()) {
        return null;
      }

      if (stream.match(/(?:;;?|#).*/)) {
        return "comment";
      }

      // A label sits alone on its line, possibly indented. Same rule as
      // pysar_core.
      if (!stream.string.slice(0, stream.pos).trim() && stream.match(/(?:::)?[^\s:,;#]+(?=:\s*(?:[;#]|$))/)) {
        return "labelName";
      }

      if (stream.match(/\b(?:0x[\da-f]+|0b[01]+|[-+]?\d+)\b/i)) {
        return "number";
      }

      // Notes such as c4 cs4 c#4 db4 cnm1 (C minus 1) and n60.
      if (stream.match(/\b(?:[a-g](?:s|f|n|#|b)?(?:m?\d+|-\d+)|n\d+)(?:_(?:if|r|v|t|tr|tv))*\b/i)) {
        return "atom";
      }

      if (stream.match(flow)) {
        return "keyword";
      }

      // Named constant like TRACK_1. In lezer, constant is a modifier tag on
      // variableName.
      if (stream.match(/\b[A-Z][A-Z_0-9]+\b/)) {
        return "variableName.constant";
      }

      if (stream.match(/[a-z_][\w.]*/i)) {
        return "variableName";
      }

      stream.next();
      return null;
    },
    languageData: { commentTokens: { line: ";;" } },
  });
}

// The colours come from the theme's custom properties. Custom properties
// inherit into the editor's shadow root.
export const mmlHighlight = syntaxHighlighting(
  HighlightStyle.define([
    { tag: tags.comment, color: "rgb(var(--shell-tint-rgb) / 46%)", fontStyle: "italic" },
    { tag: tags.labelName, color: "rgb(var(--kind-seq-rgb))", fontWeight: "600" },
    { tag: tags.keyword, color: "rgb(var(--accent-rgb) / 95%)" },
    { tag: tags.number, color: "var(--syntax-number)" },
    { tag: tags.atom, color: "var(--syntax-atom)" },
    {
      tag: tags.constant(tags.variableName),
      color: "var(--syntax-constant)",
    },
    { tag: tags.variableName, color: "var(--syntax-variable)" },
  ]),
);
export const mmlFold = foldService.of((state, start) => {
  const line = state.doc.lineAt(start);
  if (!/^\s*(?:::)?[^\s:;#]+:/.test(line.text)) {
    return null;
  }

  for (let n = line.number + 1; n <= state.doc.lines; n++) {
    const next = state.doc.line(n);
    if (/^\s*(?:::)?[^\s:;#]+:/.test(next.text)) {
      return next.from > line.to + 1
        ? {
            from: line.to,
            to: next.from - 1,
          }
        : null;
    }
  }
  return line.to < state.doc.length ? { from: line.to, to: state.doc.length } : null;
});

/**
 * The fold gutter beside the line numbers. Each label's line gets a chevron
 * in a small square. A folded label's chevron points right in the accent
 * color, since that's where code hides.
 */
export const mmlFoldGutter = foldGutter({
  markerDOM(open) {
    const marker = document.createElement("span");
    marker.className = "cm-fold-marker";
    marker.dataset.open = String(open);
    marker.title = open ? FOLD_TITLE : UNFOLD_TITLE;

    // Built from DOM calls instead of markup. No text is ever read as HTML.
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 12 12");
    svg.setAttribute("aria-hidden", "true");
    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    path.setAttribute("d", "M3 4.5 6 7.5 9 4.5");
    svg.append(path);
    marker.append(svg);
    return marker;
  },
});

export const mmlTheme = EditorView.theme(
  {
    "&": {
      height: "100%",
      color: "var(--shell-foreground, #e2dfea)",
      backgroundColor: "transparent",
      fontSize: "12px",
    },
    ".cm-scroller": {
      fontFamily: "var(--font-mono)",
      lineHeight: "1.75",
      overflow: "auto",
      scrollbarWidth: "thin",
      scrollbarColor: "rgb(var(--shell-tint-rgb) / 22%) transparent",
    },
    ".cm-content": { padding: "10px 0 60px", caretColor: "rgb(var(--accent-rgb))" },
    ".cm-line": { padding: "0 18px 0 10px" },
    ".cm-gutters": {
      backgroundColor: "transparent",
      color: "rgb(var(--shell-tint-rgb) / 34%)",
      borderRight: "1px solid rgb(var(--shell-tint-rgb) / 7%)",
      paddingRight: "2px",
    },
    ".cm-lineNumbers .cm-gutterElement": { fontVariantNumeric: "tabular-nums", fontSize: "11px" },
    ".cm-activeLineGutter": { backgroundColor: "rgb(var(--accent-rgb) / 6%)", color: "var(--accent-text, #c8b4ec)" },
    ".cm-activeLine": { backgroundColor: "rgb(var(--accent-rgb) / 4.5%)" },
    ".cm-cursor": { borderLeftColor: "rgb(var(--accent-rgb))", borderLeftWidth: "1.5px" },
    "&.cm-focused .cm-selectionBackground, .cm-selectionBackground, ::selection": {
      backgroundColor: "rgb(var(--accent-rgb) / 20%) !important",
    },
    "&.cm-focused": { outline: "none" },
    ".cm-foldGutter .cm-gutterElement": {
      display: "flex",
      alignItems: "center",
      justifyContent: "center",
      padding: "0 3px",
    },
    ".cm-fold-marker": {
      display: "grid",
      placeItems: "center",
      width: "16px",
      height: "16px",
      borderRadius: "4px",
      color: "rgb(var(--shell-tint-rgb) / 42%)",
      cursor: "pointer",
    },
    ".cm-fold-marker svg": {
      width: "12px",
      height: "12px",
      fill: "none",
      stroke: "currentColor",
      strokeWidth: "1.6",
      strokeLinecap: "round",
      strokeLinejoin: "round",
    },
    ".cm-fold-marker:hover": { color: "var(--shell-foreground)", backgroundColor: "rgb(var(--shell-tint-rgb) / 10%)" },
    '.cm-fold-marker[data-open="false"]': {
      color: "rgb(var(--accent-rgb))",
      backgroundColor: "rgb(var(--accent-rgb) / 14%)",
    },
    '.cm-fold-marker[data-open="false"] svg': { transform: "rotate(-90deg)" },
    ".cm-foldPlaceholder": {
      backgroundColor: "rgb(var(--shell-tint-rgb) / 8%)",
      border: "none",
      color: "var(--shell-search-muted)",
      borderRadius: "4px",
      padding: "0 5px",
    },
    ".cm-panels": { color: "var(--shell-foreground, #e2dfea)", backgroundColor: "var(--shell-popup, #24202b)" },
    ".cm-textfield": {
      backgroundColor: "var(--shell-background)",
      border: "1px solid rgb(var(--ink-rgb) / 15%)",
      borderRadius: "4px",
    },
    ".cm-button": {
      color: "var(--shell-foreground)",
      backgroundImage: "none",
      backgroundColor: "rgb(var(--ink-rgb) / 4%)",
      border: "1px solid rgb(var(--ink-rgb) / 15%)",
      borderRadius: "4px",
    },
    ".cm-tooltip": {
      color: "var(--shell-foreground, #e2dfea)",
      backgroundColor: "var(--shell-popup, #292331)",
      border: "1px solid var(--shell-divider, #bca2ed40)",
      borderRadius: "7px",
      boxShadow: "0 8px 24px rgb(0 0 0 / calc(35% * var(--shade)))",
    },
    ".cm-searchMatch": { backgroundColor: "rgb(var(--kind-strm-rgb) / 20%)", borderRadius: "2px" },
    ".cm-searchMatch-selected": { backgroundColor: "rgb(var(--kind-strm-rgb) / 40%)" },
    ".cm-selectionMatch": { backgroundColor: "rgb(var(--accent-rgb) / 12%)" },
  },
  { dark: true },
);
