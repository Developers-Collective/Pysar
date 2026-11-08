import type { ReactNode } from "react";
import type { NavItem } from "../sidebar/sidebarState";
import { Icon, line, outline, type IconProps } from "./Icon";

// The sidebar's view icons. Keep new ones on the 18px grid with the same round 1.45 strokes so
// they read as one set. A soft fill of the main shape (TONE) gives them depth where the sidebar
// colors them.
const TONE = { fill: "currentColor", fillOpacity: 0.2, stroke: "none" } as const;

const VIEWS: Record<NavItem, ReactNode> = {
  sounds: <>
    <path d="M2.75 4h12.5M2.75 8.5h6.5M2.75 13h5" />
    <path d="M14.1 13.4V7.6l1.9-.6" />
    <circle cx="12.35" cy="13.4" r="1.75" fill="currentColor" />
  </>,
  events: <>
    <circle cx="4" cy="9" r="2" {...TONE} /><circle cx="14" cy="4" r="2" {...TONE} /><circle cx="14" cy="14" r="2" {...TONE} />
    <circle cx="4" cy="9" r="2" /><circle cx="14" cy="4" r="2" /><circle cx="14" cy="14" r="2" /><path d="M6 9h3V4h3M9 9v5h3" />
  </>,
  banks: <>
    <rect x="2.5" y="3.5" width="13" height="11" rx="1.6" {...TONE} />
    <rect x="2.5" y="3.5" width="13" height="11" rx="1.6" />
    <path d="M6.83 9.75v4.75M11.17 9.75v4.75" />
    <path d="M6.23 3.5v6.25h1.2V3.5M10.57 3.5v6.25h1.2V3.5" fill="currentColor" />
  </>,
  // The outer bars fade so the middle reads as the loud part
  waves: <>
    <path d="M2.75 7.5v3M15.25 7.5v3" strokeOpacity={0.55} />
    <path d="M5.25 5.5v7M7.75 3.25v11.5M10.25 6v6M12.75 4.5v9" />
  </>,
  // A folder: the files a game loads together
  groups: <>
    <path d="M2.5 5.25A1.75 1.75 0 0 1 4.25 3.5h3.1l1.6 1.75h4.8a1.75 1.75 0 0 1 1.75 1.75v6.25a1.75 1.75 0 0 1-1.75 1.75H4.25A1.75 1.75 0 0 1 2.5 13.25Z" {...TONE} />
    <path d="M2.5 5.25A1.75 1.75 0 0 1 4.25 3.5h3.1l1.6 1.75h4.8a1.75 1.75 0 0 1 1.75 1.75v6.25a1.75 1.75 0 0 1-1.75 1.75H4.25A1.75 1.75 0 0 1 2.5 13.25Z" />
    <path d="M2.5 7.6h13" />
  </>,
  players: <>
    <path d="M2.75 6.75h2.9L9.6 3.5v11l-3.95-3.25h-2.9Z" {...TONE} />
    <path d="M2.75 6.75h2.9L9.6 3.5v11l-3.95-3.25h-2.9Z" />
    <path d="M12.2 6.6a3.4 3.4 0 0 1 0 4.8M14.35 4.45a6.45 6.45 0 0 1 0 9.1" />
  </>,
  // Branches of versions, like git's
  history: <>
    <circle cx="5" cy="4" r="1.9" {...TONE} /><circle cx="5" cy="14" r="1.9" {...TONE} /><circle cx="13" cy="5.5" r="1.9" {...TONE} />
    <circle cx="5" cy="4" r="1.9" /><circle cx="5" cy="14" r="1.9" /><circle cx="13" cy="5.5" r="1.9" />
    <path d="M5 5.9v6.2M13 7.4c0 3.1-8 2.6-8 4.7" />
  </>,
  problems: <>
    <path d="M7.7 3.2a1.5 1.5 0 0 1 2.6 0l5.6 9.8a1.5 1.5 0 0 1-1.3 2.25H3.4A1.5 1.5 0 0 1 2.1 13Z" {...TONE} />
    <path d="M7.7 3.2a1.5 1.5 0 0 1 2.6 0l5.6 9.8a1.5 1.5 0 0 1-1.3 2.25H3.4A1.5 1.5 0 0 1 2.1 13Z" />
    <path d="M9 7.1v3.1M9 12.6h.01" />
  </>,
  info: <>
    <circle cx="9" cy="9" r="6.5" {...TONE} />
    <circle cx="9" cy="9" r="6.5" />
    <path d="M9 8.3v4M9 5.75h.01" />
  </>,
};

export function ViewIcon({ view, ...props }: IconProps & { view: NavItem }) {
  return <Icon size={18} width="18" height="18" {...outline(1.45)} {...props}>{VIEWS[view]}</Icon>;
}

// The same things on the 16px grid, for the search field's filter keys and the views' headings
export const SpeakerIcon = line(16, 1.4, <>
  <path d="M2.5 6.25h2.25L8 3.5v9L4.75 9.75H2.5Z" />
  <path d="M10.75 5.75a3.2 3.2 0 0 1 0 4.5M12.6 4a5.7 5.7 0 0 1 0 8" />
</>);
export const BankIcon = line(16, 1.4, <>
  <rect x="2.25" y="3" width="11.5" height="10" rx="1.5" />
  <path d="M6 8.5V13M10 8.5V13" />
  <path d="M5 3h2v5.5H5ZM9 3h2v5.5H9Z" fill="currentColor" stroke="none" />
</>);
export const HashIcon = line(16, 1.4, <path d="M6.25 2.5 5 13.5M11 2.5 9.75 13.5M2.75 6h11M2.25 10h11" />);
export const ClockIcon = line(16, 1.5, <><circle cx="8" cy="8" r="5.5" /><path d="M8 5v3.25L10 10" /></>);
export const BranchIcon = line(16, 1.4, <>
  <circle cx="4.5" cy="3.5" r="1.6" /><circle cx="4.5" cy="12.5" r="1.6" /><circle cx="11.5" cy="5" r="1.6" />
  <path d="M4.5 5.1v5.8M11.5 6.6c0 2.8-7 2.3-7 4.3" />
</>);
export const HistoryIcon = line(16, 1.4, <path d="M2.6 8A5.4 5.4 0 1 0 4.2 4.2M2.4 2.2v2.6h2.6M8 5.2V8l2 1.4" />);
export const MemoryIcon = line(16, 1.4, <>
  <rect x="3.5" y="3.5" width="9" height="9" rx="1.5" />
  <path d="M6 1.5v2M10 1.5v2M6 12.5v2M10 12.5v2M1.5 6h2M1.5 10h2M12.5 6h2M12.5 10h2M6.5 6.5h3v3h-3Z" />
</>);
