import type { ComponentType } from "react";
import { line, type IconProps } from "./Icon";

// The same whatever the console calls the files (BRSTM, BCSTM, STRM and so on)
const KINDS: Record<string, ComponentType<IconProps>> = {
  SEQ: line(16, 1.4,
    <path d="M5.5 12.25a1.75 1.75 0 1 1-3.5 0 1.75 1.75 0 0 1 3.5 0Zm8-1.5a1.75 1.75 0 1 1-3.5 0 1.75 1.75 0 0 1 3.5 0ZM5.5 12.25V3.75L13.5 2v8.75M5.5 6.5l8-1.75" />),
  WAVE: line(16, 1.4, <path d="M1.5 8h2l1.5-3.5 2 7 2-9.5 2 8.5 1.5-2.5h2" />),
  STRM: line(16, 1.4,
    <path d="M14.25 8a6.25 6.25 0 1 1-12.5 0 6.25 6.25 0 0 1 12.5 0ZM9.5 8a1.5 1.5 0 1 1-3 0 1.5 1.5 0 0 1 3 0ZM8 3.75A4.25 4.25 0 0 1 12.25 8" />),
};

/** A sound kind's icon ("SEQ", "WAVE" or "STRM"). Renders nothing for another kind. */
export function KindIcon({ kind, ...props }: IconProps & { kind: string }) {
  const Kind = KINDS[kind];
  return Kind ? <Kind {...props} /> : null;
}

// A fermata
export const HoldsIcon = line(16, 1.5, <>
  <path d="M1.9 11.2a6.1 6.1 0 0 1 12.2 0" />
  <circle cx="8" cy="9.7" r="1.55" fill="currentColor" stroke="none" />
</>);
export const LoopsIcon = line(16, 1.5, <><path d="M14 8a6 6 0 1 1-6-6c1.68 0 3.29.67 4.49 1.83L14 5.33" /><path d="M14 2v3.33h-3.33" /></>);
export const HiddenIcon = line(12, 1.3, <>
  <path d="M1.5 6s1.6-3 4.5-3 4.5 3 4.5 3-1.6 3-4.5 3-4.5-3-4.5-3Z" />
  <circle cx="6" cy="6" r="1.3" />
  <path d="m2 10 8-8" />
</>);
