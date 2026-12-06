// The sections of a Help page: the outline beside the page, the section being
// read while the page scrolls and the sections that a search finds.

import { ABOUT, type HelpPage, queryWords, SHORTCUTS, searchPages } from "./helpModel";
import { plainText } from "./markdownInlineModel";
import { type Block, blocksText } from "./markdownModel";

/** A section heading of a page, as the outline beside the page lists it. */
export interface OutlineItem {
  /** The heading element's id, the anchor that a link scrolls to. */
  id: string;
  text: string;

  /** 2 for a section and 3 for a subsection, like the heading's element. */
  level: 2 | 3;
}

/**
 * A section of a page: an h2 or h3 heading and the blocks under it, up to the
 * next h2 or h3 heading.
 */
interface Section {
  heading: OutlineItem;
  blocks: Block[];
}

function sectionsOf(page: HelpPage): Section[] {
  const sections: Section[] = [];
  for (const block of page.blocks) {
    // The intro before the first heading belongs to no section.
    if (block.type !== "heading" || block.level > 3) {
      sections.at(-1)?.blocks.push(block);
      continue;
    }

    // Markdown shows a page's headings from h2 on. The article's title is h1.
    const level = block.level === 3 ? 3 : 2;
    const heading: OutlineItem = { id: block.id, text: plainText(block.children), level };
    sections.push({ heading, blocks: [] });
  }

  return sections;
}

const sectionText = (section: Section): string => `${section.heading.text}\n${blocksText(section.blocks)}`;

/**
 * List the page's sections and subsections in page order: the headings that
 * the page shows as h2 and h3. Deeper headings are left out.
 */
export function pageOutline(page: HelpPage): OutlineItem[] {
  return sectionsOf(page).map(section => section.heading);
}

/**
 * Return whether the page shows the outline of its sections beside it. A page
 * needs two sections or more. About has none, and neither has Keyboard
 * shortcuts: its sections come from the command table, not from its doc.
 */
export function showsOutline(page: HelpPage): boolean {
  return page.id !== ABOUT && page.id !== SHORTCUTS && pageOutline(page).length >= 2;
}

/**
 * Return the index of the section that the reader is at.
 *
 * tops holds the top of each section's heading in page order, in px from the
 * top of the view that the page scrolls in. The reader is at the last heading
 * whose top is at line or above it. Before any heading gets there, the reader
 * is at the first one.
 *
 * Pass atEnd when the view is scrolled to the bottom. The last headings may
 * never reach line then, so the reader is at the last heading.
 */
export function sectionAt(tops: readonly number[], line: number, atEnd: boolean): number {
  if (atEnd) {
    return tops.length - 1;
  }

  let at = 0;
  for (const [index, top] of tops.entries()) {
    if (top <= line) {
      at = index;
    }
  }

  return at;
}

/** A page that the search found, with the sections that match. */
export interface SearchMatch {
  page: HelpPage;

  /** Up to three of the page's sections, by their headings' ids and text. */
  headings: { id: string; text: string }[];
}

/**
 * Find the pages that searchPages finds for query, in the same order. Each
 * page comes with up to three of its sections whose heading or text holds a
 * word of query. The search can then open the page right at a section.
 *
 * The Keyboard shortcuts page comes without sections. It shows the command
 * table in place of its doc's sections, so their headings aren't on the page.
 */
export function searchMatches(pages: readonly HelpPage[], query: string): SearchMatch[] {
  const words = queryWords(query);
  const holds = (text: string): boolean => {
    const lower = text.toLowerCase();
    return words.some(word => lower.includes(word));
  };

  return searchPages(pages, query).map(page => {
    const sections = page.id === SHORTCUTS ? [] : sectionsOf(page);
    const matching = sections.filter(section => holds(sectionText(section)));
    const headings = matching.slice(0, 3).map(({ heading }) => ({ id: heading.id, text: heading.text }));

    return { page, headings };
  });
}
