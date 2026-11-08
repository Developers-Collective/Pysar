import { Icon, line, outline, solid, type IconProps } from "./Icon";

export const PlayIcon = (props: IconProps) => <Icon size={16} {...outline(1)} fill="currentColor" {...props}><path d="M5.5 3.2v9.6L12.8 8Z" /></Icon>;
export const PauseIcon = line(16, 2.2, <path d="M5 3.5v9M11 3.5v9" />);
export const StopIcon = solid(16, <rect x="4" y="4" width="8" height="8" rx="1.2" />);
export const SmallPlayIcon = solid(12, <path d="M3.5 2.2v7.6L9.8 6Z" />);

/** Play or pause on a 20px grid, for the player bar and the toolbars. */
export function PlaybackIcon({ pause = false, ...props }: IconProps & { pause?: boolean }) {
  return pause ? <Icon size={20} width="16" height="16" {...outline(2.5)} {...props}><path d="M7 5v10M13 5v10" /></Icon>
    : <Icon size={20} width="16" height="16" {...outline(1)} fill="currentColor" {...props}><path d="M6.5 4.5 15 10l-8.5 5.5Z" /></Icon>;
}

export function SkipIcon({ previous = false, ...props }: IconProps & { previous?: boolean }) {
  return <Icon size={20} width="16" height="16" fill="currentColor" {...props}>
    <g transform={previous ? "translate(20 0) scale(-1 1)" : undefined}>
      <path d="M4.5 4.5 12 10l-7.5 5.5Z" stroke="currentColor" strokeLinejoin="round" />
      <rect x="13.5" y="4" width="2" height="12" rx="1" />
    </g>
  </Icon>;
}

export const LoopIcon = line(16, 1.5, <path d="M3 9.5V7a2.5 2.5 0 0 1 2.5-2.5h7M10.5 2.5l2 2-2 2M13 6.5V9a2.5 2.5 0 0 1-2.5 2.5h-7M5.5 13.5l-2-2 2-2" />);
// LoopIcon as one round path
export const CycleIcon = line(16, 1.4, <path d="M11.5 4.5H6a3.5 3.5 0 0 0 0 7h4a3.5 3.5 0 0 0 1.6-6.6M10 3l1.6 1.5L10 6" />);
// A sound rendered to a recording
export const RenderIcon = line(16, 1.4, <path d="M1.8 8h2l1.6-4.2 2.2 8.4 2.2-6.4 1.4 2.2h3" />);
// The tracks of a stream
export const TracksIcon = line(16, 1.4, <>
  <path d="M4 2.5v11M8 2.5v11M12 2.5v11" opacity=".5" />
  <path d="M2.5 10h3M6.5 5.5h3M10.5 8.5h3" strokeWidth="1.8" />
</>);

// The player bar's choices, on a 24px grid
export const MixerIcon = line(24, 1.7, <>
  <path d="M5 4v16M12 4v16M19 4v16" opacity=".55" />
  <path d="M3 15h4M10 8h4M17 13h4" strokeWidth="2.6" />
</>);
export const DiceIcon = line(24, 1.7, <>
  <rect x="4" y="4" width="16" height="16" rx="4" />
  <circle cx="9" cy="9" r="1.3" fill="currentColor" stroke="none" />
  <circle cx="15" cy="15" r="1.3" fill="currentColor" stroke="none" />
  <circle cx="15" cy="9" r="1.3" fill="currentColor" stroke="none" />
  <circle cx="9" cy="15" r="1.3" fill="currentColor" stroke="none" />
</>);
export const RepeatIcon = line(24, 1.7, <path d="m17 3 4 4-4 4M21 7H7a4 4 0 0 0-4 4m4 10-4-4 4-4M3 17h14a4 4 0 0 0 4-4" />);
