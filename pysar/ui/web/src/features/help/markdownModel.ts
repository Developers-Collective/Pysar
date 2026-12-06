// Parse the docs' Markdown into blocks for the Help window. It reads a subset
// of CommonMark with GitHub's tables. HTML tags stay text and HTML comments
// are dropped.

import { type Inline, parseInline, plainText } from "./markdownInlineModel";

/** A table column's alignment. null leaves it to the page's style. */
export type Align = "left" | "center" | "right" | null;

/** Supported document blocks after Markdown parsing. */
export type Block =
  | {
      type: "heading";
      level: number;
      id: string;
      children: Inline[];
    }
  | { type: "paragraph"; children: Inline[] }
  | {
      type: "list";
      ordered: boolean;
      start: number;

      /** Tight lists show their items' paragraphs without spacing. */
      tight: boolean;
      items: Block[][];
    }
  | {
      type: "code";
      lang: string;
      text: string;
    }
  | { type: "quote"; children: Block[] }
  | {
      type: "table";
      align: Align[];
      head: Inline[][];
      rows: Inline[][][];
    }
  | { type: "rule" };

const FENCE = /^ {0,3}(`{3,}|~{3,})\s*([^`\s]*)/;
const HEADING = /^ {0,3}(#{1,6})(?:[ \t]+(.*?))?(?:[ \t]+#+)?[ \t]*$/;
const RULE = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/;
const QUOTE = /^ {0,3}> ?/;
const ITEM = /^( {0,3})([-*+]|\d{1,9}[.)])([ \t]+|$)/;
const DELIMITER_ROW = /^ {0,3}\|?[ \t]*:?-+:?[ \t]*(\|[ \t]*:?-+:?[ \t]*)*\|?[ \t]*$/;
const COMMENT = /^ {0,3}<!--/;

/** Parse a Markdown document into blocks. */
export function parseMarkdown(source: string): Block[] {
  const lines = source.replace(/\r\n?/g, "\n").replace(/\t/g, "    ").split("\n");
  return parseBlocks(lines, new Map());
}

const blank = (line: string): boolean => line.trim() === "";
const indentOf = (line: string): number => line.length - line.trimStart().length;

/** Return a list marker's kind: its bullet, or the delimiter after a number. */
const markerKind = (marker: string): string => (/\d/.test(marker) ? marker.slice(-1) : marker);

/**
 * Return whether line ends the paragraph above it without a blank line
 * between. A list item ends the paragraph only when the item has text and
 * starts with a bullet or with 1.
 */
function interrupts(line: string): boolean {
  if (FENCE.test(line) || HEADING.test(line) || RULE.test(line) || QUOTE.test(line) || COMMENT.test(line)) {
    return true;
  }

  const item = ITEM.exec(line);
  return item !== null && item[3] !== "" && (/^[-*+]$/.test(item[2]!) || parseInt(item[2]!, 10) === 1);
}

/** Parse lines into blocks. ids counts the heading anchors taken so far. */
function parseBlocks(lines: string[], ids: Map<string, number>): Block[] {
  const blocks: Block[] = [];
  let at = 0;
  while (at < lines.length) {
    const line = lines[at]!;
    if (blank(line)) {
      at++;
      continue;
    }

    if (COMMENT.test(line)) {
      while (at < lines.length && !lines[at]!.includes("-->")) {
        at++;
      }

      at++;
      continue;
    }

    if (FENCE.test(line)) {
      at = parseFence(lines, at, blocks);
      continue;
    }

    const heading = HEADING.exec(line);
    if (heading) {
      const children = parseInline(heading[2] ?? "");
      const anchor = slug(plainText(children));
      const id = uniqueId(anchor, ids);
      blocks.push({ type: "heading", level: heading[1]!.length, id, children });
      at++;
      continue;
    }

    if (RULE.test(line)) {
      blocks.push({ type: "rule" });
      at++;
      continue;
    }

    if (QUOTE.test(line)) {
      at = parseQuote(lines, at, blocks, ids);
      continue;
    }

    if (ITEM.test(line)) {
      at = parseList(lines, at, blocks, ids);
      continue;
    }

    if (startsTable(lines, at)) {
      at = parseTable(lines, at, blocks);
      continue;
    }

    const text = [line];
    at++;
    while (at < lines.length && !blank(lines[at]!) && !interrupts(lines[at]!)) {
      text.push(lines[at]!);
      at++;
    }

    const paragraph = text
      .map(each => each.trimStart())
      .join("\n")
      .trimEnd();
    blocks.push({ type: "paragraph", children: parseInline(paragraph) });
  }

  return blocks;
}

/**
 * Parse the fenced code block that starts at lines[start] and push it onto
 * blocks. Return the index of the first line after the closing fence.
 */
function parseFence(lines: string[], start: number, blocks: Block[]): number {
  const line = lines[start]!;
  const fence = FENCE.exec(line)!;
  const marker = fence[1]!;
  const indent = indentOf(line);

  // The closing fence repeats the opening fence's character at least as many
  // times. A block without one runs to the last line.
  const closing = new RegExp(`^ {0,3}${marker[0]}{${marker.length},}\\s*$`);
  const body: string[] = [];
  let at = start + 1;
  while (at < lines.length && !closing.test(lines[at]!)) {
    // The code loses as much indent as the opening fence has.
    const code = lines[at]!;
    const cut = Math.min(indent, indentOf(code));
    body.push(code.slice(cut));
    at++;
  }

  blocks.push({ type: "code", lang: fence[2] ?? "", text: body.join("\n") });
  return at + 1;
}

/**
 * Parse the block quote that starts at lines[start] and push it onto blocks.
 * Return the index of the first line after the quote.
 */
function parseQuote(lines: string[], start: number, blocks: Block[], ids: Map<string, number>): number {
  const body: string[] = [];
  let at = start;
  while (at < lines.length) {
    const line = lines[at]!;

    // Lines without > continue the quote's paragraph, as in CommonMark.
    const lazy = body.length > 0 && !blank(line) && !interrupts(line);
    if (!QUOTE.test(line) && !lazy) {
      break;
    }

    body.push(line.replace(QUOTE, ""));
    at++;
  }

  blocks.push({ type: "quote", children: parseBlocks(body, ids) });
  return at;
}

/**
 * Parse the list that starts at lines[start] and push it onto blocks. Return
 * the index of the first line after the list.
 */
function parseList(lines: string[], start: number, blocks: Block[], ids: Map<string, number>): number {
  const first = ITEM.exec(lines[start]!)!;
  const ordered = /\d/.test(first[2]!);
  const kind = markerKind(first[2]!);
  const items: Block[][] = [];
  let tight = true;
  let at = start;
  while (at < lines.length) {
    // An item with another kind of marker starts another list.
    const item = ITEM.exec(lines[at]!);
    if (!item || markerKind(item[2]!) !== kind) {
      break;
    }

    // The item's text starts after the marker and one to four spaces. Without
    // text on the line, or after a wider gap, it starts one space after it.
    const gap = item[3]!.length;
    const padding = gap === 0 || gap > 4 ? 1 : gap;
    const content = item[1]!.length + item[2]!.length + padding;
    const body = [lines[at]!.slice(content)];
    at++;
    let blankBefore = false;
    while (at < lines.length) {
      const line = lines[at]!;
      if (blank(line)) {
        body.push("");
        blankBefore = true;
        at++;
        continue;
      }

      if (indentOf(line) >= content) {
        body.push(line.slice(content));
      } else if (!blankBefore && !interrupts(line) && !ITEM.test(line)) {
        // A lazy line continues the item's paragraph without the indent.
        body.push(line.trimStart());
      } else {
        break;
      }

      blankBefore = false;
      at++;
    }

    // Blank lines between or inside items make the list loose.
    let trailing = 0;
    while (body.length && blank(body.at(-1)!)) {
      body.pop();
      trailing++;
    }

    if (body.some(blank) || (trailing > 0 && at < lines.length && ITEM.test(lines[at]!))) {
      tight = false;
    }

    items.push(parseBlocks(body, ids));
  }

  const firstNumber = ordered ? parseInt(first[2]!, 10) : 1;
  blocks.push({ type: "list", ordered, start: firstNumber, tight, items });
  return at;
}

/** Return whether lines[at] is a table's header row above its delimiter row. */
function startsTable(lines: string[], at: number): boolean {
  const delimiter = lines[at + 1];
  return lines[at]!.includes("|") && delimiter !== undefined && DELIMITER_ROW.test(delimiter);
}

/**
 * Parse the table whose header row is lines[start] and push it onto blocks.
 * Return the index of the first line after the table.
 */
function parseTable(lines: string[], start: number, blocks: Block[]): number {
  const head = cells(lines[start]!);
  const align = cells(lines[start + 1]!).map(alignOf);
  const rows: Inline[][][] = [];
  let at = start + 2;
  while (at < lines.length && !blank(lines[at]!) && lines[at]!.includes("|")) {
    // A row keeps as many cells as the header row has. Extra cells are
    // dropped and missing ones are empty.
    const row = cells(lines[at]!);
    rows.push(head.map((_, index) => parseInline(row[index] ?? "")));
    at++;
  }

  blocks.push({
    type: "table",
    align: head.map((_, index) => align[index] ?? null),
    head: head.map(cell => parseInline(cell)),
    rows,
  });
  return at;
}

/** Return the alignment that a cell of the delimiter row sets, like :---:. */
function alignOf(cell: string): Align {
  const left = cell.startsWith(":");
  const right = cell.endsWith(":");
  if (left && right) {
    return "center";
  }

  if (right) {
    return "right";
  }

  return left ? "left" : null;
}

/**
 * Split a table row into its trimmed cells without the outer pipes. An escaped
 * \| is a pipe inside a cell, and so is a pipe inside a code span.
 */
function cells(line: string): string[] {
  let text = line.trim();
  if (text.startsWith("|")) {
    text = text.slice(1);
  }

  if (text.endsWith("|") && !text.endsWith("\\|")) {
    text = text.slice(0, -1);
  }

  const found: string[] = [];
  let cell = "";
  let code = false;
  for (let index = 0; index < text.length; index++) {
    const char = text[index]!;
    if (char === "\\" && text[index + 1] === "|") {
      cell += "|";
      index++;
    } else if (char === "`") {
      code = !code;
      cell += char;
    } else if (char === "|" && !code) {
      found.push(cell.trim());
      cell = "";
    } else {
      cell += char;
    }
  }

  found.push(cell.trim());
  return found;
}

/** Extract searchable text from Markdown blocks. */
export function blocksText(blocks: readonly Block[]): string {
  return blocks
    .map(block => {
      switch (block.type) {
        case "heading":
        case "paragraph":
          return plainText(block.children);
        case "list":
          return block.items.map(blocksText).join("\n");
        case "code":
          return block.text;
        case "quote":
          return blocksText(block.children);
        case "table":
          return [block.head, ...block.rows].map(row => row.map(plainText).join(" ")).join("\n");
        case "rule":
          return "";
      }
    })
    .filter(Boolean)
    .join("\n");
}

/**
 * Format a heading's anchor as GitHub does: lowercase, without punctuation and
 * with hyphens for spaces. The heading "What's new?" gets "whats-new".
 */
export function slug(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]/gu, "")
    .replace(/\s/g, "-");
}

/** Number a repeated anchor as GitHub does: "notes", then "notes-1". */
function uniqueId(id: string, ids: Map<string, number>): string {
  const seen = ids.get(id);
  ids.set(id, (seen ?? -1) + 1);
  return seen === undefined ? id : `${id}-${seen + 1}`;
}
