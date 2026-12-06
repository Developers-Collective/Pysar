import { type ReactElement, type RefObject, useEffect, useState } from "react";
import styles from "./HelpOutline.module.css";
import { type OutlineItem, sectionAt } from "./sectionsModel";

// A heading counts as reached once its top is this close to the top of the
// body, in px. A link to a heading scrolls it to 12px below the top, by the
// heading's scroll-margin-top in Markdown.module.css.
const READING_LINE = 32;

interface HelpOutlineProps {
  /** A class from the article's styles that positions the outline. */
  className?: string;
  items: readonly OutlineItem[];

  /** The island's body that the page scrolls in. */
  body: RefObject<HTMLDivElement | null>;

  /** Scroll the page to the heading with this id. */
  onPick: (id: string) => void;
}

/**
 * Show the outline of a page's sections, with the section being read marked.
 * The mark follows the page as it scrolls in body. A click on a section scrolls
 * the page to it.
 */
export function HelpOutline({ className, items, body, onPick }: HelpOutlineProps): ReactElement {
  const reading = useReading(items, body);
  const classes = className ? `${styles.outline} ${className}` : styles.outline;

  return (
    <aside className={classes} aria-label="On this page">
      <p className={styles.title} aria-hidden="true">
        On this page
      </p>
      <ol>
        {items.map(item => (
          <li key={item.id} data-level={item.level}>
            <button
              type="button"
              aria-current={item.id === reading ? "location" : undefined}
              onClick={() => onPick(item.id)}
            >
              {item.text}
            </button>
          </li>
        ))}
      </ol>
    </aside>
  );
}

/** Return the id of the section being read, updated as the body scrolls. */
function useReading(items: readonly OutlineItem[], body: RefObject<HTMLDivElement | null>): string | null {
  const [reading, setReading] = useState<string | null>(null);

  useEffect(() => {
    const scroller = body.current;
    if (!scroller) {
      return;
    }

    const update = (): void => {
      const top = scroller.getBoundingClientRect().top;
      const tops = items.map(item => headingTop(scroller, item.id) - top);
      const atEnd = scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 1;
      setReading(items[sectionAt(tops, READING_LINE, atEnd)]?.id ?? null);
    };

    update();
    scroller.addEventListener("scroll", update, { passive: true });
    return () => scroller.removeEventListener("scroll", update);
  }, [items, body]);

  return reading;
}

/**
 * Return the viewport top of the heading with id, in px. A heading that isn't
 * on the page gets Infinity, so it never counts as reached.
 */
function headingTop(scroller: HTMLElement, id: string): number {
  const heading = scroller.querySelector(`[id="${CSS.escape(id)}"]`);
  return heading ? heading.getBoundingClientRect().top : Number.POSITIVE_INFINITY;
}
