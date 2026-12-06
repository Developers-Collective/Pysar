// Cmd/Ctrl+P label palette. Labels in the active sequence sort first, followed
// by the rest of the file.

import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import type { SequenceFlowLabel } from "../../../shared/sequences";
import { labelOptionTitle, NO_MATCHING_LABELS } from "./editorWords";
import styles from "./SequenceEditor.module.css";

type Label = SequenceFlowLabel & { line: number };
const MOST = 200;

/**
 * The palette: a search field over the file's labels.
 *
 * The query matches part of a label's name or its exact line number. Enter or
 * a click passes the label to onPick. Escape and a click outside the palette
 * call onClose.
 */
export function LabelPalette({
  labels,
  focusSymbol,
  entireFile,
  onPick,
  onClose,
}: {
  labels: Label[];
  focusSymbol: string;
  entireFile: boolean;
  onPick(label: Label): void;
  onClose(): void;
}) {
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    input.current?.focus();
  }, []);
  const found = useMemo(() => {
    const words = query.trim().toLowerCase();
    const scored = labels.flatMap(label => {
      if (!words) {
        return [{ label, rank: 2 }];
      }

      if (String(label.line) === words) {
        return [{ label, rank: 0 }];
      }

      const at = label.name.toLowerCase().indexOf(words);
      return at < 0 ? [] : [{ label, rank: at === 0 ? 0 : 1 }];
    });
    const here = (label: Label) => entireFile || label.included;
    scored.sort(
      (a, b) =>
        Number(here(b.label)) - Number(here(a.label)) ||
        a.rank - b.rank ||
        Number(b.label.public) - Number(a.label.public) ||
        a.label.line - b.label.line,
    );
    return scored.slice(0, MOST);
  }, [labels, query, entireFile]);
  useEffect(() => {
    setIndex(0);
  }, [query]);

  // Scroll the list by hand. scrollIntoView would also scroll the app's panels
  // around it.
  useEffect(() => {
    const box = list.current;
    const option = box?.querySelector<HTMLElement>('[aria-selected="true"]');
    if (!box || !option) {
      return;
    }

    const top = option.offsetTop - box.offsetTop;
    const bottom = top + option.offsetHeight;
    if (top < box.scrollTop) {
      box.scrollTop = top - 6;
    } else if (bottom > box.scrollTop + box.clientHeight) {
      box.scrollTop = bottom - box.clientHeight + 6;
    }
  }, [index]);
  const mark = (name: string): ReactNode => {
    const words = query.trim();
    const at = words ? name.toLowerCase().indexOf(words.toLowerCase()) : -1;
    return at < 0 ? (
      name
    ) : (
      <>
        {name.slice(0, at)}
        <mark>{name.slice(at, at + words.length)}</mark>
        {name.slice(at + words.length)}
      </>
    );
  };
  const firstOther = found.findIndex(each => !(entireFile || each.label.included));
  return (
    <>
      <div className={styles.paletteScrim} onPointerDown={onClose} />
      <div
        className={styles.palette}
        role="dialog"
        aria-label="Go to a label"
        onKeyDown={event => {
          if (event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            onClose();
          } else if (event.key === "ArrowDown") {
            event.preventDefault();
            setIndex(i => Math.min(found.length - 1, i + 1));
          } else if (event.key === "ArrowUp") {
            event.preventDefault();
            setIndex(i => Math.max(0, i - 1));
          } else if (event.key === "Enter" && found[index]) {
            event.preventDefault();
            onPick(found[index]!.label);
          }
        }}
      >
        <input
          ref={input}
          value={query}
          onChange={event => setQuery(event.target.value)}
          placeholder="Label or line number"
          aria-label="Label"
          aria-controls="label-palette-list"
          aria-activedescendant={found[index] ? `label-option-${index}` : undefined}
          spellCheck={false}
        />
        <div className={styles.paletteList} ref={list} id="label-palette-list" role="listbox">
          {found.map(({ label }, i) => (
            <div key={`${label.symbol}/${label.line}`}>
              {i === 0 && (entireFile || label.included) && !entireFile && (
                <p className={styles.paletteGroup}>This sequence</p>
              )}
              {i === firstOther && <p className={styles.paletteGroup}>Other sequences</p>}
              <button
                type="button"
                id={`label-option-${i}`}
                role="option"
                aria-selected={i === index}
                data-current={label.symbol === focusSymbol || undefined}
                title={labelOptionTitle(label.symbol, label.line)}
                onPointerMove={() => setIndex(i)}
                onClick={() => onPick(label)}
              >
                <span>{mark(label.name)}</span>
                <small>
                  {label.kind === "call"
                    ? "Subsequence"
                    : label.kind === "track"
                      ? `Track ${label.track}`
                      : label.kind === "branch"
                        ? "Branch"
                        : label.public
                          ? "Stored"
                          : "Label"}
                </small>
                <small>{label.line}</small>
              </button>
            </div>
          ))}
          {!found.length && <p className={styles.paletteEmpty}>{NO_MATCHING_LABELS}</p>}
        </div>
      </div>
    </>
  );
}
