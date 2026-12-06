import { line } from "./Icon";

/** Overlapping documents on a 16 px grid. */
export const CopyIcon = line(
  16,
  1.4,
  <>
    <rect x="5.5" y="5.5" width="8" height="8" rx="1.8" />
    <path d="M10.5 3.4a1.6 1.6 0 0 0-1.5-.9H4.1c-.9 0-1.6.7-1.6 1.6V9c0 .7.4 1.2.9 1.5" />
  </>,
);

/** Clipboard on a 16 px grid. */
export const PasteIcon = line(
  16,
  1.4,
  <>
    <path
      d={
        "M5.5 3H4.6c-.9 0-1.6.7-1.6 1.6v8.3c0 .9.7 1.6 1.6 1.6h6.8c.9 0 1.6-.7 " + "1.6-1.6V4.6c0-.9-.7-1.6-1.6-1.6h-.9"
      }
    />
    <rect x="5.5" y="1.75" width="5" height="2.5" rx=".9" />
  </>,
);

/** Add a copy, shown as overlapping documents with a plus. */
export const DuplicateIcon = line(
  16,
  1.4,
  <>
    <rect x="5.5" y="5.5" width="8.5" height="8.5" rx="1.8" />
    <path
      d={
        "M10.5 3.75v-.5c0-.69-.56-1.25-1.25-1.25h-6c-.69 0-1.25.56-1.25 1.25v6c0 .69.56 1.25 " +
        "1.25 1.25h.5M9.75 8v3.75M7.88 9.88h3.75"
      }
    />
  </>,
);

/** Tab outline with a baseline on a 16 px grid. */
export const TabIcon = line(
  16,
  1.4,
  <path d="M1.5 12.75h13M3.5 12.75v-7c0-.69.56-1.25 1.25-1.25h6.5c.69 0 1.25.56 1.25 1.25v7" />,
);

/** Downward arrow into a tray on a 16 px grid. */
export const DropIcon = line(
  16,
  1.4,
  <path
    d={"M8 1.75v7.5M4.75 6 8 9.25 11.25 6M2 10.25v2.5c0 .69.56 1.25 1.25 1.25h9.5c.69 0 " + "1.25-.56 1.25-1.25v-2.5"}
  />,
);
