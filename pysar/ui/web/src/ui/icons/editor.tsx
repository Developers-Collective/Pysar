import type { ReactElement, ReactNode } from "react";
import { Icon, type IconProps, line, outline } from "./Icon";

/** Magnifier sized for the code toolbar. */
export const FindIcon = line(20, 1.4, <path d="M8.5 14a5.5 5.5 0 1 1 0-11 5.5 5.5 0 0 1 0 11ZM12.5 12.5 17 17" />);

/** Upward export arrow on the toolbar's 20 px grid. */
export const ExportIcon = line(20, 1.4, <path d="M10 3v9M6.5 6.5 10 3l3.5 3.5M4 12v4h12v-4" />);

/** Downward import arrow, the export arrow turned around. */
export const ImportIcon = line(20, 1.4, <path d="M10 3v9M6.5 8.5 10 12l3.5-3.5M4 12v4h12v-4" />);

/** Piano keys on the toolbar's 20 px grid. */
export const KeyboardIcon = line(20, 1.4, <path d="M3 5h14v10H3zM7 5v6M10 11v4M13 5v6M7 11v4M13 11v4" />);

/** Backward history action on a 20 px grid. */
export const UndoIcon = line(20, 1.4, <path d="m7 3-4 4 4 4M3 7h8a5 5 0 0 1 0 10" />);

/** Forward history action on a 20 px grid. */
export const RedoIcon = line(20, 1.4, <path d="m13 3 4 4-4 4m4-4H9a5 5 0 0 0 0 10" />);

/** Paired notes on the toolbar's 20 px grid. */
export const NotesIcon = line(
  20,
  1.4,
  <>
    <path d="M8 15V5l8-2v10" />
    <circle cx="6" cy="15" r="2" />
    <circle cx="14" cy="13" r="2" />
  </>,
);

/** Overflow actions on a 20 px grid. */
export const MoreIcon = line(20, 2.5, <path d="M4.6 10h.01M10 10h.01M15.4 10h.01" />);

// The editor's layouts. Their data-pane part is the pane the layout shows.
const pane = (y: number, height: number): ReactElement => (
  <rect data-pane x="3.5" y={y} width="9" height={height} rx=".6" fill="currentColor" stroke="none" opacity=".3" />
);

/** Editor layout with the score pane highlighted. */
export const ScoreLayoutIcon = line(
  16,
  1.2,
  <>
    <rect x="2.5" y="3" width="11" height="10" rx="1.6" />
    <path d="M2.5 11h11" />
    {pane(4, 6)}
  </>,
);

/** Editor layout with the upper half highlighted. */
export const SplitLayoutIcon = line(
  16,
  1.2,
  <>
    <rect x="2.5" y="3" width="11" height="10" rx="1.6" />
    <path d="M2.5 8h11" />
    {pane(4, 3)}
  </>,
);

/** Editor layout with the code pane highlighted. */
export const CodeLayoutIcon = line(
  16,
  1.2,
  <>
    <rect x="2.5" y="3" width="11" height="10" rx="1.6" />
    <path d="M2.5 5.5h11" />
    {pane(6.5, 5.5)}
  </>,
);

/** Playback-follow mark on a 16 px grid. */
export const FollowIcon = line(16, 1.4, <path d="M2.5 8h8.5M8.5 5l3 3-3 3M13.5 3.5v9" />);

/** Grid alignment mark on a 16 px grid. */
export const SnapIcon = line(16, 1.3, <path d="M3 3v10M8 3v10M13 3v10M3 8h10" />);

/** Compact problem mark on a 16 px grid. */
export const ExclamationIcon = line(16, 1.8, <path d="M8 3v6M8 11.5v.5" />);

/** Reveal a sequence event in its source code. */
export const ToCodeIcon = line(
  12,
  1.4,
  <>
    <path d="M2.5 3.5h7M2.5 6h4M2.5 8.5h3" />
    <path d="m8 6.5 1.75 1.75L8 10" />
  </>,
);

/** Speaker with a cross when audition is muted. */
export function AuditionIcon({ muted, ...props }: IconProps & { muted: boolean }): ReactElement {
  return (
    <Icon size={16} {...outline(1.4)} {...props}>
      <path d="M3 6.2h2.2L8.5 3.5v9L5.2 9.8H3zM10.8 5.8a3 3 0 0 1 0 4.4" />
      {muted && <path d="M10.5 6.5l3 3M13.5 6.5l-3 3" />}
    </Icon>
  );
}

const FILL = { fill: "currentColor", stroke: "none" } as const;

// The navigator's rows, on a 14px grid.
const ROWS = {
  call: (
    <>
      <path d="M3.25 3.75h4.5a2.6 2.6 0 0 1 0 5.2H4.5" />
      <path d="m6.4 7.1-1.9 1.85 1.9 1.85" />
    </>
  ),
  loop: (
    <>
      <path d="M10.9 8.1A4 4 0 1 1 9.65 4" />
      <path d="M10.4 1.9v2.5H7.9" />
    </>
  ),
  branch: (
    <>
      <path d="M3.5 11.25V8.1a3.1 3.1 0 0 1 3.1-3.1h4.4" />
      <path d="m9 3 2 2-2 2" />
    </>
  ),
  track: (
    <>
      <path d="M3.5 3v8" />
      <path d="M3.5 7h7" />
      <path d="m8.75 5.25 1.75 1.75-1.75 1.75" />
    </>
  ),
  label: (
    <>
      <path d="M2.75 3.6v3.2l4.5 4.5a.9.9 0 0 0 1.27 0l2.78-2.78a.9.9 0 0 0 0-1.27l-4.5-4.5H3.6a.85.85 0 0 0-.85.85Z" />
      <circle cx="5.3" cy="5.3" r=".75" {...FILL} />
    </>
  ),
  line: (
    <>
      <path d="M11 3.5v3.25a2 2 0 0 1-2 2H3.5" />
      <path d="m5.75 6.5-2.25 2.25L5.75 11" />
    </>
  ),

  // Small mark: another sound starts here. Big mark: this sound starts here.
  starts: <path d="M5.5 4.75v4.5L9 7z" {...FILL} />,
  start: <path d="M4.5 3.5v7l5.5-3.5z" {...FILL} />,
} satisfies Record<string, ReactNode>;

export type RowIconName = keyof typeof ROWS;

/** Mark a navigator row by its sequence command kind. */
export function RowIcon({ name, ...props }: IconProps & { name: RowIconName }): ReactElement {
  return (
    <Icon size={14} {...outline(1.3)} {...props}>
      {ROWS[name]}
    </Icon>
  );
}

/** Return-to-start arrow for compact playback controls. */
export const RestartIcon = line(
  12,
  1.5,
  <>
    <path d="M3.5 3.5v2.75h2.75" />
    <path d="M3.75 6.1A3.25 3.25 0 1 1 4.6 8.6" />
  </>,
);
