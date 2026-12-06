import type { ReactElement, ReactNode } from "react";
import { Icon, type IconProps, line, outline } from "./Icon";

const SWITCH = (
  <>
    <rect x="1" y="3.5" width="14" height="9" rx="2" />
    <path d="M4 3.5v9M12 3.5v9" />
    <circle cx="2.5" cy="6" r=".65" fill="currentColor" stroke="none" />
    <circle cx="13.5" cy="10" r=".65" fill="currentColor" stroke="none" />
  </>
);

const THREE_DS_SCREENS = (
  <>
    <rect x="2" y="1.75" width="12" height="5.5" rx="1.2" />
    <rect x="4.5" y="8.75" width="7" height="5.5" rx="1.2" />
  </>
);

// Plain hardware without logos. PlatformBadge.module.css colors each one.
const PLATFORMS: Record<string, ReactNode> = {
  Switch: SWITCH,
  "Switch 2": (
    <>
      {SWITCH}
      <path d="M6.2 6.3c0-1.7 3.6-1.7 3.6 0 0 1.4-3.6 2.1-3.6 4h3.6" />
    </>
  ),
  "Switch / Switch 2": SWITCH,

  // Two screens, one above the other.
  DS: (
    <>
      <rect x="3.5" y="1.75" width="9" height="5.5" rx="1.2" />
      <rect x="3.5" y="8.75" width="9" height="5.5" rx="1.2" />
    </>
  ),

  // The cube with its handle, and the lid of its disc.
  GameCube: (
    <>
      <rect x="2.5" y="4.5" width="11" height="9.5" rx="1.5" />
      <path d="M5 4.5V2.5h6v2" />
      <circle cx="8" cy="9.25" r="2.25" />
    </>
  ),

  // A wider top screen over a narrower one, and the circle pad.
  "3DS": (
    <>
      {THREE_DS_SCREENS}
      <circle cx="1.95" cy="10.45" r="1.2" strokeWidth=".85" />
    </>
  ),

  // The remote, with its pad and button.
  Wii: (
    <>
      <rect x="5.5" y="1.5" width="5" height="13" rx="2" />
      <path d="M8 4v2M7 5h2" />
      <circle cx="8" cy="9" r=".9" fill="currentColor" stroke="none" />
    </>
  ),

  // The GamePad: a screen between two sticks.
  "Wii U": (
    <>
      <rect x="1.5" y="3.5" width="13" height="9" rx="2.5" />
      <rect x="5" y="5.25" width="6" height="5.5" rx=".8" />
      <circle cx="3.25" cy="6.25" r=".8" fill="currentColor" stroke="none" />
      <circle cx="12.75" cy="9.75" r=".8" fill="currentColor" stroke="none" />
    </>
  ),
};

/** Draw a console glyph by platform label. Unknown consoles render nothing. */
export function PlatformIcon({ platform, ...props }: IconProps & { platform: string }): ReactElement | null {
  const glyph = PLATFORMS[platform];
  if (!glyph) {
    return null;
  }

  return (
    <Icon size={16} {...outline(1.3)} {...props}>
      {glyph}
    </Icon>
  );
}

/** Two screens and a filled circle pad on a 16 px grid. */
export const ThreeDsDotIcon = line(
  16,
  1.3,
  <>
    {THREE_DS_SCREENS}
    <circle cx="2.75" cy="10.5" r=".9" fill="currentColor" stroke="none" />
  </>,
);
