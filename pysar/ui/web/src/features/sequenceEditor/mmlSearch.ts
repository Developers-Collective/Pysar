import {
  closeSearchPanel,
  findNext,
  findPrevious,
  getSearchQuery,
  replaceAll,
  replaceNext,
  SearchQuery,
  search,
  setSearchQuery,
} from "@codemirror/search";
import { EditorView, type Panel, type ViewUpdate } from "@codemirror/view";
import { INVALID_SEARCH_PATTERN } from "./editorWords";

function searchPanel(view: EditorView): Panel {
  const dom = document.createElement("div");
  dom.className = "pysar-search";
  const first = document.createElement("div");
  first.className = "pysar-search-row";
  const second = document.createElement("div");
  second.className = "pysar-search-row";
  const find = document.createElement("input");
  find.type = "text";
  find.placeholder = "Find in source";
  find.setAttribute("aria-label", "Find");
  find.setAttribute("main-field", "true");
  const replace = document.createElement("input");
  replace.type = "text";
  replace.placeholder = "Replace with";
  replace.setAttribute("aria-label", "Replace with");
  const count = document.createElement("span");
  count.className = "pysar-search-count";
  count.setAttribute("aria-live", "polite");
  const buttons = (label: string, callback: () => void, icon?: string) => {
    const button = document.createElement("button");
    button.type = "button";
    button.title = label;
    button.setAttribute("aria-label", label);
    if (icon) {
      const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      svg.setAttribute("viewBox", "0 0 20 20");
      svg.setAttribute("aria-hidden", "true");
      const path = document.createElementNS(svg.namespaceURI, "path");
      path.setAttribute("d", icon);
      path.setAttribute("fill", "none");
      path.setAttribute("stroke", "currentColor");
      path.setAttribute("stroke-width", "1.5");
      path.setAttribute("stroke-linecap", "round");
      path.setAttribute("stroke-linejoin", "round");
      svg.append(path);
      button.append(svg);
    } else {
      button.textContent = label;
    }
    button.addEventListener("click", callback);
    return button;
  };
  const options = document.createElement("div");
  options.className = "pysar-search-options";
  const toggles = [
    ["caseSensitive", "Match case", "Aa"],
    ["regexp", "Regular expression", ".*"],
    ["wholeWord", "Whole word", "Ab"],
  ] as const;
  const controls = toggles.map(([key, label, text]) => {
    const button = buttons(label, () => {
      const query = getSearchQuery(view.state);
      view.dispatch({
        effects: setSearchQuery.of(
          new SearchQuery({
            ...query,
            [key]: !query[key],
          }),
        ),
      });
    });
    button.textContent = text;
    options.append(button);
    return button;
  });
  const updateQuery = () => {
    const query = getSearchQuery(view.state);
    view.dispatch({
      effects: setSearchQuery.of(
        new SearchQuery({
          ...query,
          search: find.value,
          replace: replace.value,
        }),
      ),
    });
  };
  find.addEventListener("input", updateQuery);
  replace.addEventListener("input", updateQuery);
  const replaceButton = buttons("Replace", () => {
    replaceNext(view);
  });
  const replaceAllButton = buttons("Replace all", () => {
    replaceAll(view);
  });
  first.append(
    find,
    count,
    buttons(
      "Previous match",
      () => {
        findPrevious(view);
      },
      "m6 12 4-4 4 4",
    ),
    buttons(
      "Next match",
      () => {
        findNext(view);
      },
      "m6 8 4 4 4-4",
    ),
    buttons(
      "Close find",
      () => {
        closeSearchPanel(view);
        view.focus();
      },
      "m6 6 8 8m0-8-8 8",
    ),
  );
  second.append(replace, replaceButton, replaceAllButton, options);
  dom.append(first, second);
  dom.addEventListener("keydown", event => {
    if (event.key === "Escape") {
      event.preventDefault();
      closeSearchPanel(view);
      view.focus();
    } else if (event.key === "Enter") {
      event.preventDefault();
      (event.shiftKey ? findPrevious : findNext)(view);
    }
    event.stopPropagation();
  });
  const sync = () => {
    const query = getSearchQuery(view.state);
    if (find.value !== query.search) {
      find.value = query.search;
    }
    if (replace.value !== query.replace) {
      replace.value = query.replace;
    }
    toggles.forEach(([key], i) => controls[i]!.setAttribute("aria-pressed", String(query[key])));
    replace.disabled = replaceButton.disabled = replaceAllButton.disabled = view.state.readOnly;
    let matches = 0;
    if (query.valid) {
      const cursor = query.getCursor(view.state);
      while (!cursor.next().done && matches < 10000) {
        matches++;
      }
    }
    count.textContent = !query.search
      ? ""
      : !query.valid
        ? INVALID_SEARCH_PATTERN
        : `${matches}${matches >= 10000 ? "+" : ""} match${matches === 1 ? "" : "es"}`;
    find.setAttribute("aria-invalid", String(Boolean(query.search) && !query.valid));
  };
  sync();
  return {
    dom,
    top: true,
    mount() {
      find.focus();
      find.select();
    },
    update(update: ViewUpdate) {
      if (update.docChanged || update.transactions.some(tr => tr.effects.length)) {
        sync();
      }
    },
  };
}

export const mmlSearch = [
  search({ createPanel: searchPanel }),
  EditorView.baseTheme({
    ".pysar-search": {
      padding: "10px 12px",
      display: "grid",
      gap: "7px",
      fontFamily: "system-ui, sans-serif",
      fontSize: "12px",
      background: "var(--shell-popup)",
      borderBottom: "1px solid rgb(var(--shell-tint-rgb) / 13%)",
    },
    ".pysar-search-row": { display: "flex", alignItems: "center", gap: "6px", flexWrap: "wrap", minWidth: "0" },
    ".pysar-search input": {
      flex: "1 1 120px",
      minWidth: "80px",
      maxWidth: "none",
      width: "120px",
      boxSizing: "border-box",
      height: "30px",
      padding: "5px 9px",
      font: "inherit",
      color: "var(--shell-foreground)",
      background: "var(--shell-background)",
      border: "1px solid rgb(var(--shell-tint-rgb) / 17%)",
      borderRadius: "5px",
      outline: "none",
    },
    ".pysar-search input:focus": {
      borderColor: "rgb(var(--accent-rgb))",
      boxShadow: "0 0 0 1px rgb(var(--accent-rgb) / 25%)",
    },
    ".pysar-search button": {
      display: "inline-flex",
      justifyContent: "center",
      alignItems: "center",
      flexShrink: "0",
      height: "30px",
      minWidth: "28px",
      padding: "4px 8px",
      margin: "0",
      border: "1px solid rgb(var(--shell-tint-rgb) / 13%)",
      borderRadius: "5px",
      color: "var(--shell-search-muted)",
      background: "rgb(var(--ink-rgb) / 2%)",
      font: "inherit",
      cursor: "pointer",
      position: "static",
    },
    ".pysar-search button svg": { width: "16px", height: "16px" },
    ".pysar-search button:hover, .pysar-search button[aria-pressed=true]": {
      background: "rgb(var(--shell-tint-rgb) / 13%)",
      color: "var(--shell-foreground)",
    },
    ".pysar-search button:disabled, .pysar-search input:disabled": { opacity: ".4", cursor: "default" },
    ".pysar-search-options": { display: "flex", gap: "4px", marginLeft: "auto" },
    ".pysar-search-count": { color: "var(--shell-search-muted)", fontSize: "10px", whiteSpace: "nowrap" },
  }),
];
