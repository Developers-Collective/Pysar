// Parse inline Markdown inside paragraphs, headings and table cells. It reads
// code spans, emphasis, links, images and line breaks. HTML tags stay text.

/** Inline content within a paragraph, heading or table cell. */
export type Inline =
  | { type: "text"; text: string }
  | { type: "code"; text: string }
  | { type: "strong"; children: Inline[] }
  | { type: "em"; children: Inline[] }
  | {
      type: "link";
      href: string;
      children: Inline[];
    }
  | {
      type: "image";
      src: string;
      alt: string;
    }
  | { type: "break" };

/** A parsed inline node and the index just past its Markdown. */
interface Token {
  node: Inline;
  end: number;
}

/** A link's label and href as written, and the index just past the link. */
interface LinkSource {
  label: string;
  href: string;
  end: number;
}

/** ASCII punctuation that CommonMark permits a backslash to escape. */
const PUNCTUATION = /[!-/:-@[-`{-~]/;

/** A letter or a digit in any script. */
const WORD = /[\p{L}\p{N}]/u;

const AUTOLINK = /^<(https?:\/\/[^\s<>]+)>/;

// The (href "title") after a link's label, with an optional title. An href in
// <> may hold spaces, and a bare href may hold balanced parentheses.
const LINK_TARGET = /^\(\s*(<[^>\n]*>|[^\s()]*(?:\([^\s()]*\)[^\s()]*)*)(?:\s+("[^"]*"|'[^']*'))?\s*\)/;

/** Parse inline Markdown in a paragraph, heading or table cell. */
export function parseInline(text: string): Inline[] {
  const out: Inline[] = [];
  let plain = "";
  const flush = (): void => {
    if (plain) {
      out.push({ type: "text", text: plain });
    }

    plain = "";
  };

  let at = 0;
  while (at < text.length) {
    const char = text[at]!;
    const next = text[at + 1];
    if (char === "\\" && next === "\n") {
      flush();
      out.push({ type: "break" });
      at += 2;
      continue;
    }

    if (char === "\\" && next !== undefined && PUNCTUATION.test(next)) {
      plain += next;
      at += 2;
      continue;
    }

    if (char === "\n") {
      // Two spaces before a line's end break the line. Otherwise it's a space.
      if (plain.endsWith("  ")) {
        plain = plain.trimEnd();
        flush();
        out.push({ type: "break" });
      } else {
        plain = plain.trimEnd() + " ";
      }

      at++;
      continue;
    }

    const token = tokenAt(text, at);
    if (token) {
      flush();
      out.push(token.node);
      at = token.end;
      continue;
    }

    // A run of backticks that nothing closes stays text as a whole, so its
    // later backticks can't open a shorter code span.
    const literal = char === "`" ? backtickRun(text, at) : char;
    plain += literal;
    at += literal.length;
  }

  flush();
  return out;
}

/**
 * Parse the code span, emphasis, image or link that starts at text[at].
 * Return null when none starts there.
 */
function tokenAt(text: string, at: number): Token | null {
  const char = text[at];
  if (char === "`") {
    return codeSpanAt(text, at);
  }

  if (char === "*" || char === "_") {
    return emphasisAt(text, at);
  }

  if (char === "!" && text[at + 1] === "[") {
    const image = linkAt(text, at + 1);
    if (!image) {
      return null;
    }

    const alt = plainText(parseInline(image.label));
    return { node: { type: "image", src: image.href, alt }, end: image.end };
  }

  if (char === "[") {
    const link = linkAt(text, at);
    if (!link) {
      return null;
    }

    const children = parseInline(link.label);
    return { node: { type: "link", href: link.href, children }, end: link.end };
  }

  if (char !== "<") {
    return null;
  }

  const autolink = AUTOLINK.exec(text.slice(at));
  if (!autolink) {
    return null;
  }

  const url = autolink[1]!;
  const children: Inline[] = [{ type: "text", text: url }];
  return { node: { type: "link", href: url, children }, end: at + autolink[0].length };
}

const backtickRun = (text: string, at: number): string => /^`+/.exec(text.slice(at))![0];

/**
 * Parse the code span that opens with the run of backticks at text[at].
 * Return null when no run of as many backticks closes it.
 */
function codeSpanAt(text: string, at: number): Token | null {
  const run = backtickRun(text, at);

  // Only a run of as many backticks closes the code span.
  let end = text.indexOf(run, at + run.length);
  while (end !== -1 && text[end + run.length] === "`") {
    end = text.indexOf(run, end + run.length + 1);
  }

  if (end === -1) {
    return null;
  }

  // Line breaks in the code read as spaces. As in CommonMark, one space at
  // each end is padding when both ends have one.
  let code = text.slice(at + run.length, end).replace(/\n/g, " ");
  if (code.length > 2 && code.startsWith(" ") && code.endsWith(" ") && code.trim()) {
    code = code.slice(1, -1);
  }

  return { node: { type: "code", text: code }, end: end + run.length };
}

/**
 * Parse the link written as [label](href "title") that starts at text[at].
 * Return null when no link starts there. The title is dropped.
 */
function linkAt(text: string, at: number): LinkSource | null {
  const close = labelEnd(text, at);
  if (close === -1 || text[close + 1] !== "(") {
    return null;
  }

  const target = LINK_TARGET.exec(text.slice(close + 1));
  if (!target) {
    return null;
  }

  const href = target[1]!.replace(/^<(.*)>$/, "$1");
  return { label: text.slice(at + 1, close), href, end: close + 1 + target[0].length };
}

/**
 * Return the index of the ] that closes the label opening at text[at], or -1
 * when nothing closes it. Escaped brackets and brackets in code spans don't
 * count. Other brackets inside the label have to pair up.
 */
function labelEnd(text: string, at: number): number {
  let depth = 0;
  for (let index = at; index < text.length; index++) {
    const char = text[index];
    if (char === "\\") {
      index++;
    } else if (char === "`") {
      const end = text.indexOf("`", index + 1);
      if (end !== -1) {
        index = end;
      }
    } else if (char === "[") {
      depth++;
    } else if (char === "]") {
      depth--;
      if (depth === 0) {
        return index;
      }
    }
  }

  return -1;
}

/**
 * Parse the emphasis that opens with the * or _ delimiter at text[at]. Return
 * null when that delimiter can't open emphasis or nothing closes it.
 */
function emphasisAt(text: string, at: number): Token | null {
  const char = text[at]!;
  const run = text.slice(at).match(char === "*" ? /^\*+/ : /^_+/)![0];
  const size = run.length >= 2 ? 2 : 1;
  const delimiter = char.repeat(size);
  const before = text[at - 1] ?? " ";
  const after = text[at + size] ?? " ";

  // A delimiter opens only before a character that isn't a space. An
  // underscore inside a word such as SE_UI_PAGE opens nothing.
  if (/\s/.test(after)) {
    return null;
  }

  if (char === "_" && WORD.test(before)) {
    return null;
  }

  let search = at + size;
  while (search < text.length) {
    const close = text.indexOf(delimiter, search);
    if (close === -1) {
      return null;
    }

    // Skip code spans between the delimiters.
    const tick = text.indexOf("`", search);
    if (tick !== -1 && tick < close) {
      const end = text.indexOf("`", tick + 1);
      if (end !== -1 && end > close) {
        search = end + 1;
        continue;
      }
    }

    const inner = text.slice(at + size, close);
    const closesHere =
      inner.length > 0 &&
      !/\s/.test(text[close - 1]!) &&
      (char === "*" || !WORD.test(text[close + size] ?? " ")) &&
      // A single * mustn't close on half of a **.
      (size === 2 || text[close + 1] !== char || text[close - 1] === char);
    if (closesHere) {
      const children = parseInline(inner);
      const node: Inline = size === 2 ? { type: "strong", children } : { type: "em", children };
      return { node, end: close + size };
    }

    search = close + 1;
  }

  return null;
}

/** Extract plain text from inline content without its formatting. */
export function plainText(inline: readonly Inline[]): string {
  return inline
    .map(node => {
      switch (node.type) {
        case "text":
        case "code":
          return node.text;
        case "image":
          return node.alt;
        case "break":
          return " ";
        default:
          return plainText(node.children);
      }
    })
    .join("");
}
