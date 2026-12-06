import type { ComponentType, ReactElement } from "react";
import { type IconProps, line } from "./Icon";

// One icon per kind, whatever the console calls the files (BRSTM, BCSTM,
// STRM and so on).
const KINDS: Record<string, ComponentType<IconProps>> = {
  SEQ: line(
    16,
    1.4,
    <path
      d={
        "M5.5 12.25a1.75 1.75 0 1 1-3.5 0 1.75 1.75 0 0 1 3.5 0Zm8-1.5a1.75 1.75 0 1 1-3.5 0 " +
        "1.75 1.75 0 0 1 3.5 0ZM5.5 12.25V3.75L13.5 2v8.75M5.5 6.5l8-1.75"
      }
    />,
  ),
  WAVE: line(16, 1.4, <path d="M1.5 8h2l1.5-3.5 2 7 2-9.5 2 8.5 1.5-2.5h2" />),
  STRM: line(
    16,
    1.4,
    <path
      d={
        "M14.25 8a6.25 6.25 0 1 1-12.5 0 6.25 6.25 0 0 1 12.5 0ZM9.5 8a1.5 1.5 0 1 1-3 0 1.5 " +
        "1.5 0 0 1 3 0ZM8 3.75A4.25 4.25 0 0 1 12.25 8"
      }
    />,
  ),
};

/** A glyph for SEQ, WAVE or STRM. Other kinds render nothing. */
export function KindIcon({ kind, ...props }: IconProps & { kind: string }): ReactElement | null {
  const Kind = KINDS[kind];

  return Kind ? <Kind {...props} /> : null;
}

/**
 * A note with a plus, for New sound. A bare plus already opens a tab in the
 * tab strip.
 */
export const NewSoundIcon = line(
  16,
  1.4,
  <>
    <path d="M6 12.25a1.75 1.75 0 1 1-3.5 0 1.75 1.75 0 0 1 3.5 0ZM6 12.25V3.5l4.75-1.25" />
    <path d="M11.75 8v5M9.25 10.5h5" />
  </>,
);

/** Two opposed arrows, for Replace: new audio goes in where the old was. */
export const ReplaceIcon = line(
  16,
  1.4,
  <path d="M2.75 5.25h10.5M10.75 2.75l2.5 2.5-2.5 2.5M13.25 10.75H2.75M5.25 8.25l-2.5 2.5 2.5 2.5" />,
);

/** A square that an arrow turns into a circle, for Convert. */
export const ConvertIcon = line(
  16,
  1.4,
  <>
    <path d="M2.25 2.25h4.5v4.5h-4.5zM9.25 4.5h2.25v2.5M9.75 5.5l1.75 1.75 1.75-1.75" />
    <circle cx="11.5" cy="11.5" r="2.25" />
  </>,
);

/** Fermata for sounds that hold a note. */
export const HoldsIcon = line(
  16,
  1.5,
  <>
    <path d="M1.9 11.2a6.1 6.1 0 0 1 12.2 0" />
    <circle cx="8" cy="9.7" r="1.55" fill="currentColor" stroke="none" />
  </>,
);

/** Circular loop marker on a 16 px grid. */
export const LoopsIcon = line(
  16,
  1.5,
  <>
    <path d="M14 8a6 6 0 1 1-6-6c1.68 0 3.29.67 4.49 1.83L14 5.33" />
    <path d="M14 2v3.33h-3.33" />
  </>,
);

/** Crossed-out eye for hidden sounds on a 12 px grid. */
export const HiddenIcon = line(
  12,
  1.3,
  <>
    <path d="M1.5 6s1.6-3 4.5-3 4.5 3 4.5 3-1.6 3-4.5 3-4.5-3-4.5-3Z" />
    <circle cx="6" cy="6" r="1.3" />
    <path d="m2 10 8-8" />
  </>,
);
