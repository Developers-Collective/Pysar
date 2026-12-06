import type { ReactElement, ReactNode } from "react";
import type { NavItem } from "../../core/workspace/sidebarState";
import { Icon, type IconProps, line, outline } from "./Icon";

// Navigation glyphs share an 18 px grid and round 1.45 px strokes. The soft
// fill gives the main shape depth when the sidebar colors it.
const TONE = { fill: "currentColor", fillOpacity: 0.2, stroke: "none" } as const;

const FOLDER =
  "M2.5 5.25A1.75 1.75 0 0 1 4.25 3.5h3.1l1.6 1.75h4.8a1.75 1.75 0 0 1 1.75 " +
  "1.75v6.25a1.75 1.75 0 0 1-1.75 1.75H4.25A1.75 1.75 0 0 1 2.5 13.25Z";

const VIEWS: Record<NavItem, ReactNode> = {
  sounds: (
    <>
      <path d="M2.75 4h12.5M2.75 8.5h6.5M2.75 13h5" />
      <path d="M14.1 13.4V7.6l1.9-.6" />
      <circle cx="12.35" cy="13.4" r="1.75" fill="currentColor" />
    </>
  ),
  events: (
    <>
      <circle cx="4" cy="9" r="2" {...TONE} />
      <circle cx="14" cy="4" r="2" {...TONE} />
      <circle cx="14" cy="14" r="2" {...TONE} />
      <circle cx="4" cy="9" r="2" />
      <circle cx="14" cy="4" r="2" />
      <circle cx="14" cy="14" r="2" />
      <path d="M6 9h3V4h3M9 9v5h3" />
    </>
  ),
  banks: (
    <>
      <rect x="2.5" y="3.5" width="13" height="11" rx="1.6" {...TONE} />
      <rect x="2.5" y="3.5" width="13" height="11" rx="1.6" />
      <path d="M6.83 9.75v4.75M11.17 9.75v4.75" />
      <path d="M6.23 3.5v6.25h1.2V3.5M10.57 3.5v6.25h1.2V3.5" fill="currentColor" />
    </>
  ),

  // The outer bars fade so the middle reads as the loud part.
  waves: (
    <>
      <path d="M2.75 7.5v3M15.25 7.5v3" strokeOpacity={0.55} />
      <path d="M5.25 5.5v7M7.75 3.25v11.5M10.25 6v6M12.75 4.5v9" />
    </>
  ),

  // A folder: the files a game loads together.
  groups: (
    <>
      <path d={FOLDER} {...TONE} />
      <path d={FOLDER} />
      <path d="M2.5 7.6h13" />
    </>
  ),

  // Players and Mix and Categories share the faders. Each view groups
  // sounds to mix or limit them. The shape stays when the family changes.
  players: (
    <>
      <circle cx="4" cy="11" r="1.6" {...TONE} />
      <circle cx="9" cy="6" r="1.6" {...TONE} />
      <circle cx="14" cy="8.5" r="1.6" {...TONE} />
      <circle cx="4" cy="11" r="1.6" />
      <circle cx="9" cy="6" r="1.6" />
      <circle cx="14" cy="8.5" r="1.6" />
      <path d="M4 3v6.4M4 12.6V15M9 3v1.4M9 7.6V15M14 3v3.9M14 10.1V15" />
    </>
  ),

  // Branches of versions, like git's.
  history: (
    <>
      <circle cx="5" cy="4" r="1.9" {...TONE} />
      <circle cx="5" cy="14" r="1.9" {...TONE} />
      <circle cx="13" cy="5.5" r="1.9" {...TONE} />
      <circle cx="5" cy="4" r="1.9" />
      <circle cx="5" cy="14" r="1.9" />
      <circle cx="13" cy="5.5" r="1.9" />
      <path d="M5 5.9v6.2M13 7.4c0 3.1-8 2.6-8 4.7" />
    </>
  ),
  problems: (
    <>
      <path d="M7.7 3.2a1.5 1.5 0 0 1 2.6 0l5.6 9.8a1.5 1.5 0 0 1-1.3 2.25H3.4A1.5 1.5 0 0 1 2.1 13Z" {...TONE} />
      <path d="M7.7 3.2a1.5 1.5 0 0 1 2.6 0l5.6 9.8a1.5 1.5 0 0 1-1.3 2.25H3.4A1.5 1.5 0 0 1 2.1 13Z" />
      <path d="M9 7.1v3.1M9 12.6h.01" />
    </>
  ),
  info: (
    <>
      <circle cx="9" cy="9" r="6.5" {...TONE} />
      <circle cx="9" cy="9" r="6.5" />
      <path d="M9 8.3v4M9 5.75h.01" />
    </>
  ),
};

/** Draw a navigation view's glyph on its shared 18 px grid. */
export function ViewIcon({ view, ...props }: IconProps & { view: NavItem }): ReactElement {
  return (
    <Icon size={18} width="18" height="18" {...outline(1.45)} {...props}>
      {VIEWS[view]}
    </Icon>
  );
}

// Smaller navigation glyphs fit the search filters and view headings.

/** Compact mark shared by Players and Mix and Categories. */
export const FadersIcon = line(
  16,
  1.4,
  <>
    <circle cx="3.5" cy="10" r="1.4" />
    <circle cx="8" cy="5.5" r="1.4" />
    <circle cx="12.5" cy="8" r="1.4" />
    <path d="M3.5 2.5v6.1M3.5 11.4v2.1M8 2.5v1.6M8 6.9v6.6M12.5 2.5v4.1M12.5 9.4v4.1" />
  </>,
);

/** Keyboard bank mark for filters and view headings. */
export const BankIcon = line(
  16,
  1.4,
  <>
    <rect x="2.25" y="3" width="11.5" height="10" rx="1.5" />
    <path d="M6 8.5V13M10 8.5V13" />
    <path d="M5 3h2v5.5H5ZM9 3h2v5.5H9Z" fill="currentColor" stroke="none" />
  </>,
);

/** Sound ID mark on a 16 px grid. */
export const HashIcon = line(16, 1.4, <path d="M6.25 2.5 5 13.5M11 2.5 9.75 13.5M2.75 6h11M2.25 10h11" />);

/** Duration mark on a 16 px grid. */
export const ClockIcon = line(
  16,
  1.5,
  <>
    <circle cx="8" cy="8" r="5.5" />
    <path d="M8 5v3.25L10 10" />
  </>,
);

/** Version branch mark on a 16 px grid. */
export const BranchIcon = line(
  16,
  1.4,
  <>
    <circle cx="4.5" cy="3.5" r="1.6" />
    <circle cx="4.5" cy="12.5" r="1.6" />
    <circle cx="11.5" cy="5" r="1.6" />
    <path d="M4.5 5.1v5.8M11.5 6.6c0 2.8-7 2.3-7 4.3" />
  </>,
);

/** Recent history mark on a 16 px grid. */
export const HistoryIcon = line(16, 1.4, <path d="M2.6 8A5.4 5.4 0 1 0 4.2 4.2M2.4 2.2v2.6h2.6M8 5.2V8l2 1.4" />);

/** Chip outline for memory usage on a 16 px grid. */
export const MemoryIcon = line(
  16,
  1.4,
  <>
    <rect x="3.5" y="3.5" width="9" height="9" rx="1.5" />
    <path d="M6 1.5v2M10 1.5v2M6 12.5v2M10 12.5v2M1.5 6h2M1.5 10h2M12.5 6h2M12.5 10h2M6.5 6.5h3v3h-3Z" />
  </>,
);
