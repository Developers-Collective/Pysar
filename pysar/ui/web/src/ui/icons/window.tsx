import type { ReactElement } from "react";
import { Icon, type IconProps, line, outline } from "./Icon";

/** The title bar's sidebar button. The open sidebar shows as a tinted strip. */
export function SidebarIcon({
  side,
  open,
  ...props
}: IconProps & { side: "left" | "right"; open: boolean }): ReactElement {
  return (
    <Icon size={20} {...outline(1.5)} {...props}>
      {open && (
        <rect x={side === "left" ? 3 : 13} y="3" width="4" height="14" fill="currentColor" stroke="none" opacity=".3" />
      )}
      <rect x="2.5" y="2.5" width="15" height="15" rx="2.5" />
      <path d={side === "left" ? "M7.5 2.5v15" : "M12.5 2.5v15"} />
    </Icon>
  );
}

/** Three-line app menu mark on a 16 px grid. */
export const MenuIcon = line(16, 1.5, <path d="M3 4h10M3 8h10M3 12h10" />);

/** Gear sized for the window toolbar. */
export const SettingsIcon = line(
  20,
  1.5,
  <>
    <path
      d={
        "M8.5 2h3l1 2.5 1.5.9 2.7-.4 1.5 2.6-1.7 2v.8l1.7 2-1.5 2.6-2.7-.4-1.5.9-1 " +
        "2.5h-3l-1-2.5-1.5-.9-2.7.4-1.5-2.6 1.7-2v-.8l-1.7-2L3.3 5l2.7.4 1.5-.9L8.5 2Z"
      }
    />
    <circle cx="10" cy="10" r="3" />
  </>,
);

/** Backward navigation arrow on a 20 px grid. */
export const BackIcon = line(20, 1.5, <path d="M17 10H3m6-6-6 6 6 6" />);

/** Forward navigation arrow on a 20 px grid. */
export const ForwardIcon = line(20, 1.5, <path d="M3 10h14m-6-6 6 6-6 6" />);

/** Add-tab mark on an 18 px grid. */
export const NewTabIcon = line(18, 1.5, <path d="M9 3v12M3 9h12" />);

/** Window outline with one tab on a 20 px grid. */
export const TabsIcon = line(
  20,
  1.5,
  <>
    <rect x="2.5" y="3.5" width="15" height="13" rx="2" />
    <path d="M9 3.5v1.5a1.5 1.5 0 0 0 1.5 1.5h7" />
  </>,
);

/** Tab window with a magnifier in its lower corner. */
export const TabSearchIcon = line(
  20,
  1.5,
  <>
    <path d="M17.5 9.5v-4a2 2 0 0 0-2-2h-11a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h5" />
    <path d="M9 3.5v1.5a1.5 1.5 0 0 0 1.5 1.5h7" />
    <circle cx="14" cy="14" r="2.75" />
    <path d="m16 16 2 2" />
  </>,
);

/** Download mark on a 20 px grid. */
export const UpdateIcon = line(
  20,
  1.5,
  <>
    <circle cx="10" cy="10" r="7.25" />
    <path d="M10 6.5v7M7 10.75l3 3 3-3" />
  </>,
);

/** Open book for documentation on a 20 px grid. */
export const BookIcon = line(
  20,
  1.5,
  <path
    d={
      "M10 5.75C8.4 4.4 6.1 3.9 3 4.1v11c3.1-.2 5.4.3 7 1.65 1.6-1.35 3.9-1.85 7-1.65v-11c-3.1-.2-5.4.3-7 " +
      "1.65Zm0 0v11"
    }
  />,
);

/** Megaphone for release news on a 20 px grid. */
export const NewsIcon = line(
  20,
  1.5,
  <>
    <path d="M3.25 8.25H6.5l6.75-3.75v11L6.5 11.75H3.25Z" />
    <path d="M6.5 11.75v3.5H9v-2.1M15.75 8a2.9 2.9 0 0 1 0 4" />
  </>,
);

/** Open-in-window mark for compact controls on a 12 px grid. */
export const PopOutIcon = line(
  12,
  1.2,
  <path
    d={
      "M5 2.5H3.25a.75.75 0 0 0-.75.75v5.5c0 .41.34.75.75.75h5.5c.41 0 .75-.34.75-.75V7M7 " +
      "2.5h2.5V5M9.25 2.75 5.5 6.5"
    }
  />,
);

/** Palette for the appearance settings section. */
export const AppearanceIcon = line(
  16,
  1.3,
  <>
    <path
      d={
        "M8 1.75a6.25 6.25 0 1 0 0 12.5c.8 0 1.25-.5 1.25-1.1 " +
        "0-.3-.12-.58-.32-.8-.2-.24-.32-.52-.32-.84 0-.62.5-1.12 1.12-1.12h1.33a3.19 3.19 0 0 " +
        "0 3.19-3.19C14.25 4.2 11.45 1.75 8 1.75Z"
      }
    />
    <circle cx="4.75" cy="7.5" r=".9" fill="currentColor" stroke="none" />
    <circle cx="6.6" cy="4.6" r=".9" fill="currentColor" stroke="none" />
    <circle cx="9.9" cy="4.6" r=".9" fill="currentColor" stroke="none" />
  </>,
);

/** Piano keys for the MIDI settings section. */
export const MidiIcon = line(
  16,
  1.3,
  <>
    <rect x="2.25" y="3.25" width="11.5" height="9.5" rx="1" />
    <path d="M8 3.25v9.5M5.1 9v3.75M10.9 9v3.75" />
    <path d="M4.4 3.25h1.4V9H4.4zM10.2 3.25h1.4V9h-1.4z" fill="currentColor" />
  </>,
);

/** Shield for the privacy settings section. */
export const PrivacyIcon = line(
  16,
  1.3,
  <path d="M8 1.75 2.75 3.6v4.1c0 3.2 2.2 5.6 5.25 6.55 3.05-.95 5.25-3.35 5.25-6.55V3.6L8 1.75Z" />,
);
