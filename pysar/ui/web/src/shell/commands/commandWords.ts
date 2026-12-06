// Reasons a shell command cannot run in the current archive or view. These
// also appear beside disabled commands in the palette.

export const NO_ARCHIVE = "No archive open";
export const NO_SOUND = "No sound selected";
export const NOT_IN_LIST = "Works in the Sounds view";
export const NOT_AVAILABLE = "Not available now";
export const ONE_SOUND_FILE = "A sound file holds one sound";
export const SOUND_FILE_ONLY = "Works on a sound file opened on its own";
export const ONE_AT_A_TIME = "Works on one sound at a time";
export const SEQUENCE_ONLY = "Only sequences open in the editor";
export const SEQUENCE_WAVES_ONLY = "Only sequences play waves of a bank";
export const ALTO_EVENTS_ONLY = "Only Alto archives have events";
export const NO_BACK = "Nothing to go back to";
export const NO_FORWARD = "Nothing to go forward to";
export const NO_LINK = "No link for this yet";
export const NOTHING_PLAYING = "Nothing playing";
export const NO_PREVIOUS_SOUND = "No sound before this one";
export const NO_NEXT_SOUND = "No sound after this one";
export const emptySound = (id: number): string => `#${id} plays nothing`;
export const missingAltoView = (view: string): string => `Alto archives have no ${view}`;

// Reasons for a view's own player, like the Waves view's.
export const NOTHING_TO_PLAY = "Nothing to play";
export const NOTHING_BEFORE = "Nothing before this one";
export const NOTHING_AFTER = "Nothing after this one";

// Why a host command is off, when the host says it is.
export const HOST_REASONS: Record<string, string> = {
  "edit.undo": "Nothing to undo",
  "edit.redo": "Nothing to redo",
  "file.restoreSession": "No previous session to restore",
  "window.moveTab": "The window has one tab",
  "view.previousTab": "The window has one tab",
  "view.nextTab": "The window has one tab",
};
