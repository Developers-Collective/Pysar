import { line } from "./Icon";

/** Dismiss buttons on the standard 16 px grid. */
export const CloseIcon = line(16, 1.4, <path d="m4.5 4.5 7 7M11.5 4.5l-7 7" />);

/** Dismiss mark for compact chips on a 12 px grid. */
export const SmallCloseIcon = line(12, 1.4, <path d="m3.5 3.5 5 5m0-5-5 5" />);

/** Confirmation mark on the standard 16 px grid. */
export const CheckIcon = line(16, 1.4, <path d="M3.5 8.5 6.5 11.5 12.5 4.5" />);

/** Confirmation mark for compact rows on a 12 px grid. */
export const SmallCheckIcon = line(12, 1.6, <path d="m2.5 6.25 2.25 2.25 4.75-5" />);

/** Confirmation badge with a circular outline. */
export const CheckCircleIcon = line(
  16,
  1.4,
  <>
    <circle cx="8" cy="8" r="5.9" />
    <path d="m5.4 8.2 1.8 1.8 3.4-3.7" />
  </>,
);

/** Triangular warning mark on a 16 px grid. */
export const WarningIcon = line(16, 1.4, <path d="M8 2.2 1.8 13.3h12.4L8 2.2ZM8 6.5v3M8 11.4h.01" />);

/** Circular error mark on a 16 px grid. */
export const ErrorIcon = line(
  16,
  1.4,
  <>
    <circle cx="8" cy="8" r="5.9" />
    <path d="M8 4.9v3.5M8 11h.01" />
  </>,
);

/** Blocked actions or sounds with no playable content. */
export const SlashCircleIcon = line(
  16,
  1.4,
  <>
    <circle cx="8" cy="8" r="5.4" />
    <path d="m4.4 11.6 7.2-7.2" />
  </>,
);

/** Add actions on the standard 16 px grid. */
export const PlusIcon = line(16, 1.4, <path d="M4 8h8M8 4v8" />);

/** Minus for zooming out and for marking a removed item, on a 16 px grid. */
export const MinusIcon = line(16, 1.4, <path d="M4 8h8" />);

/** Informational notice mark on a 24 px grid. */
export const NoticeIcon = line(
  24,
  1.6,
  <>
    <circle cx="12" cy="12" r="9" />
    <path d="M12 11v5m0-8h.01" />
  </>,
);

/** Warning mark sized for a notice beside its message. */
export const LargeWarningIcon = line(24, 1.6, <path d="M12 3 2.5 20h19L12 3ZM12 10v4m0 3h.01" />);

/** Missing-file notice mark on a 24 px grid. */
export const MissingFileNoticeIcon = line(
  24,
  1.6,
  <path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9l-6-6ZM14 3v6h6M12 12v3m0 3h.01" />,
);

/** Failed-view mark on a 20 px grid. */
export const ViewErrorIcon = line(20, 1.4, <path d="M10 3.5 17 16H3z M10 8.5v3.5 M10 14.2v.1" />);

/** Backward disclosure mark on a 16 px grid. */
export const ChevronLeftIcon = line(16, 1.6, <path d="M10 3.5 5.5 8l4.5 4.5" />);

/** Forward disclosure mark on a 16 px grid. */
export const ChevronRightIcon = line(16, 1.4, <path d="m6 3.5 4.5 4.5L6 12.5" />);

/** Expanded disclosure mark on a 16 px grid. */
export const ChevronDownIcon = line(16, 1.6, <path d="m4.5 6.5 3.5 3.5 3.5-3.5" />);

/** Collapsed disclosure mark on a 12 px grid. */
export const SmallChevronRightIcon = line(12, 1.5, <path d="m4.5 2.5 3.5 3.5-3.5 3.5" />);

/** Expanded disclosure mark on a 12 px grid. */
export const SmallChevronDownIcon = line(12, 1.5, <path d="m3 4.5 3 3 3-3" />);

/** Upward disclosure mark on a 12 px grid. */
export const SmallChevronUpIcon = line(12, 1.5, <path d="m3 7.5 3-3 3 3" />);

/** Directional link mark on a 16 px grid. */
export const ArrowRightIcon = line(16, 1.4, <path d="M2.5 8h11M10 4.5 13.5 8 10 11.5" />);

/** Upward step mark on a 12 px grid. */
export const SmallArrowUpIcon = line(12, 1.5, <path d="M6 9.5v-7M2.75 5.5 6 2.25 9.25 5.5" />);

/** Downward step mark on a 12 px grid. */
export const SmallArrowDownIcon = line(12, 1.5, <path d="M6 2.5v7M2.75 6.5 6 9.75 9.25 6.5" />);

/** Link to a destination outside the current view. */
export const OpenIcon = line(16, 1.4, <path d="M5.5 10.5 10.5 5.5M6.5 5.5h4v4" />);

/** Magnifier on the standard 16 px grid. */
export const SearchIcon = line(
  16,
  1.4,
  <>
    <circle cx="7" cy="7" r="4.3" />
    <path d="m10.3 10.3 3.2 3.2" />
  </>,
);

/** Filter control mark on a 16 px grid. */
export const FunnelIcon = line(16, 1.4, <path d="M2.25 3.25h11.5L9.25 8.5v4.25l-2.5 1.25V8.5Z" />);

/** Edit control mark on a 16 px grid. */
export const PencilIcon = line(
  16,
  1.4,
  <>
    <path d="M10.6 2.9a1.75 1.75 0 0 1 2.5 2.5L5.6 12.9l-3.3.8.8-3.3Z" />
    <path d="m9.4 4.1 2.5 2.5" />
  </>,
);

/** Counterclockwise reset arrow on a 16 px grid. */
export const ResetIcon = line(16, 1.4, <path d="M3.2 7.2A5 5 0 1 1 4.6 11.6M3 3.6v3.8h3.8" />);

/** Clockwise counterpart of the reset arrow. */
export const RetryIcon = line(16, 1.4, <path d="M12.8 7.2A5 5 0 1 0 11.4 11.6M13 3.6v3.8H9.2" />);

/** Return arrow for discarding an edit. */
export const DiscardIcon = line(
  16,
  1.5,
  <>
    <path d="M6 3.5 3.5 6 6 8.5" />
    <path d="M3.5 6h5.75a3.25 3.25 0 0 1 0 6.5H5.5" />
  </>,
);

/** Trash can for every action that deletes or removes, on a 16 px grid. */
export const TrashIcon = line(
  16,
  1.4,
  <path
    d={
      "M3 4.5h10M6.25 4.5V3.25c0-.41.34-.75.75-.75h2c.41 0 .75.34.75.75V4.5M4.5 4.5l.55 8.1c.04.51" +
      ".46.9.97.9h3.96c.51 0 .93-.39.97-.9l.55-8.1M6.75 7v4M9.25 7v4"
    }
  />,
);

/** Source-code mark on a 16 px grid. */
export const CodeIcon = line(16, 1.4, <path d="M5.5 4.5 2 8l3.5 3.5M10.5 4.5 14 8l-3.5 3.5M9 3 7 13" />);

/** Document outline on a 16 px grid. */
export const FileIcon = line(
  16,
  1.2,
  <path d="M9.5 1.8H4.3a1 1 0 0 0-1 1v10.4a1 1 0 0 0 1 1h7.4a1 1 0 0 0 1-1V5ZM9.5 1.8V5h3.2" />,
);

/** Document with a question mark for a missing file. */
export const MissingFileIcon = line(
  16,
  1.4,
  <>
    <path d="M9.5 1.8H4.3a1 1 0 0 0-1 1v10.4a1 1 0 0 0 1 1h7.4a1 1 0 0 0 1-1V5ZM9.5 1.8V5h3.2" />
    <path d="M6.6 8a1.45 1.45 0 1 1 2 1.35c-.4.17-.6.5-.6.9v.2M8 12.2h.01" />
  </>,
);

/** Split document for a damaged file. */
export const BrokenFileIcon = line(
  16,
  1.4,
  <path
    d={
      "M9.5 1.8H4.3a1 1 0 0 0-1 1V8l1.6 1.2L6.4 8l1.5 1.2L9.4 8l1.6 1.2L12.7 8V5ZM9.5 " +
      "1.8V5h3.2M3.3 11v2.2a1 1 0 0 0 1 1h7.4a1 1 0 0 0 1-1V11"
    }
  />,
);

/** Disk mark for saved state on a 16 px grid. */
export const SavedIcon = line(
  16,
  1.4,
  <path
    d={"M3 2.5h7.6L13.5 5.4v7.1a1 1 0 0 1-1 1h-9a1 1 0 0 1-1-1v-9a1 1 0 0 1 1-1ZM5 " + "2.5v3h5v-3M5 13.5V10h6v3.5"}
  />,
);

/** Closed folder on a 16 px grid. */
export const FolderIcon = line(
  16,
  1.4,
  <path d="M2 4.75a1 1 0 0 1 1-1h3l1.5 1.5H13a1 1 0 0 1 1 1v5.75a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1Z" />,
);

/** Open folder for toolbar actions on a 20 px grid. */
export const OpenFolderIcon = line(
  20,
  1.5,
  <path d="M2.5 6V4.5a1 1 0 0 1 1-1H8l2 2h6.5a1 1 0 0 1 1 1V8M2.5 8h15l-1.5 8h-12l-1.5-8Z" />,
);

/** Folder and magnifier for finding missing files. */
export const FindFilesIcon = line(
  16,
  1.4,
  <>
    <path d="M7 12.5H2.8a1 1 0 0 1-1-1v-8a1 1 0 0 1 1-1h3.4l1.5 1.6h5.5a1 1 0 0 1 1 1V7" />
    <circle cx="11" cy="10.6" r="2.1" />
    <path d="m12.6 12.2 1.6 1.6" />
  </>,
);
