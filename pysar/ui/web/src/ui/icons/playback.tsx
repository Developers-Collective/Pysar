import type { ReactElement } from "react";
import { Icon, type IconProps, line, outline, solid } from "./Icon";

/** Filled play triangle with an outline on the 16 px grid. */
export const PlayIcon = (props: IconProps): ReactElement => (
  <Icon size={16} {...outline(1)} fill="currentColor" {...props}>
    <path d="M5.5 3.2v9.6L12.8 8Z" />
  </Icon>
);

/** Pause bars on a 16 px grid. */
export const PauseIcon = line(16, 2.2, <path d="M5 3.5v9M11 3.5v9" />);

/** Filled stop square on a 16 px grid. */
export const StopIcon = solid(16, <rect x="4" y="4" width="8" height="8" rx="1.2" />);

/** Filled play triangle for compact rows on a 12 px grid. */
export const SmallPlayIcon = solid(12, <path d="M3.5 2.2v7.6L9.8 6Z" />);

/** Play or pause on a 20px grid, for the player bar and the toolbars. */
export function PlaybackIcon({ pause = false, ...props }: IconProps & { pause?: boolean }): ReactElement {
  if (pause) {
    return (
      <Icon size={20} width="16" height="16" {...outline(2.5)} {...props}>
        <path d="M7 5v10M13 5v10" />
      </Icon>
    );
  }

  return (
    <Icon size={20} width="16" height="16" {...outline(1)} fill="currentColor" {...props}>
      <path d="M6.5 4.5 15 10l-8.5 5.5Z" />
    </Icon>
  );
}

/** Mirror the next-track glyph for the previous-track action. */
export function SkipIcon({ previous = false, ...props }: IconProps & { previous?: boolean }): ReactElement {
  return (
    <Icon size={20} width="16" height="16" fill="currentColor" {...props}>
      <g transform={previous ? "translate(20 0) scale(-1 1)" : undefined}>
        <path d="M4.5 4.5 12 10l-7.5 5.5Z" stroke="currentColor" strokeLinejoin="round" />
        <rect x="13.5" y="4" width="2" height="12" rx="1" />
      </g>
    </Icon>
  );
}

/** Two arrows around the loop region. */
export const LoopIcon = line(
  16,
  1.5,
  <path
    d={"M3 9.5V7a2.5 2.5 0 0 1 2.5-2.5h7M10.5 2.5l2 2-2 2M13 6.5V9a2.5 2.5 0 0 1-2.5 " + "2.5h-7M5.5 13.5l-2-2 2-2"}
  />,
);

/** Rounded single-path counterpart of the loop arrows. */
export const CycleIcon = line(
  16,
  1.4,
  <path d="M11.5 4.5H6a3.5 3.5 0 0 0 0 7h4a3.5 3.5 0 0 0 1.6-6.6M10 3l1.6 1.5L10 6" />,
);

/** Waveform for rendering a sound to a recording. */
export const RenderIcon = line(16, 1.4, <path d="M1.8 8h2l1.6-4.2 2.2 8.4 2.2-6.4 1.4 2.2h3" />);

/** Three faders for the tracks of a stream. */
export const TracksIcon = line(
  16,
  1.4,
  <>
    <path d="M4 2.5v11M8 2.5v11M12 2.5v11" opacity=".5" />
    <path d="M2.5 10h3M6.5 5.5h3M10.5 8.5h3" strokeWidth="1.8" />
  </>,
);

/** Player choices on a 24 px grid. */
export const MixerIcon = line(
  24,
  1.7,
  <>
    <path d="M5 4v16M12 4v16M19 4v16" opacity=".55" />
    <path d="M3 15h4M10 8h4M17 13h4" strokeWidth="2.6" />
  </>,
);

/** Random playback choice on a 24 px grid. */
export const DiceIcon = line(
  24,
  1.7,
  <>
    <rect x="4" y="4" width="16" height="16" rx="4" />
    <circle cx="9" cy="9" r="1.3" fill="currentColor" stroke="none" />
    <circle cx="15" cy="15" r="1.3" fill="currentColor" stroke="none" />
    <circle cx="15" cy="9" r="1.3" fill="currentColor" stroke="none" />
    <circle cx="9" cy="15" r="1.3" fill="currentColor" stroke="none" />
  </>,
);

/** Repeat arrows on the player toolbar's 24 px grid. */
export const RepeatIcon = line(
  24,
  1.7,
  <path d="m17 3 4 4-4 4M21 7H7a4 4 0 0 0-4 4m4 10-4-4 4-4M3 17h14a4 4 0 0 0 4-4" />,
);

/** Headphones on the player toolbar's 24 px grid. */
export const HeadphonesIcon = line(
  24,
  1.7,
  <>
    <path d="M5 14v-2a7 7 0 0 1 14 0v2" />
    <rect x="3" y="14" width="5" height="7" rx="1.8" />
    <rect x="16" y="14" width="5" height="7" rx="1.8" />
  </>,
);
