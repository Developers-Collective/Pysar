import { currentPlatform, keysOf, type Platform } from "../../core/commands/commandTable";
import { plural as counted, count as number } from "../../core/wording/words";
import type { StatusReadout } from "../../core/workspace/viewStatus";

/**
 * The sequence editor's draft, like "Draft not applied (3 lines changed)". null
 * once applied.
 */
export function draftNote(dirty: boolean, changedLines: number): { text: string; dirty: true } | null {
  if (!dirty) {
    return null;
  }

  const text = changedLines ? `Draft not applied (${counted(changedLines, "line")} changed)` : "Draft not applied";
  return { text, dirty: true };
}

export const READ_ONLY = { text: "Read-only", dirty: false };

export const RETURN_TO_JUMP = "Go back";

export const DIALECT_TITLE = "The MML dialect of this sequence";

/**
 * The tooltip of the Plays readout. It names the key that plays the score
 * from the line's note.
 */
export const playsTitle = (platform: Platform): string =>
  "How often the score plays the note of this line and where first. " +
  keysOf("editor.playFrom", platform) +
  " plays from there.";

/**
 * The readouts on the right of the editor's status bar: the cursor, the
 * dialect and the command at the cursor.
 *
 * Pass plays when the score plays the line's notes. It says how often the
 * score plays them and in which bar it first does. Pass back after a jump to
 * a label. The readouts then offer a way back.
 */
export function editorReadouts({
  line,
  column,
  dialect,
  command,
  plays,
  back,
  platform,
}: {
  line: number;
  column: number;
  dialect: string;
  command?: string;
  plays?: { count: number; bar: string } | null;
  back?: () => void;
  platform?: Platform;
}): StatusReadout[] {
  const times = plays && (plays.count === 1 ? "once" : `${number(plays.count)}×`);
  return [
    ...(back ? [{ key: "back", text: RETURN_TO_JUMP, priority: 25, run: back }] : []),
    ...(command ? [{ key: "command", text: command, title: command, mono: true, priority: 15 }] : []),
    ...(plays
      ? [
          {
            key: "plays",
            text: `Plays ${times}, first in bar ${plays.bar}`,
            title: playsTitle(platform ?? currentPlatform()),
            priority: 15,
          },
        ]
      : []),
    { key: "cursor", text: `Ln ${number(line)}, Col ${number(column)}`, priority: 35 },
    { key: "dialect", text: dialect, title: DIALECT_TITLE, priority: 12 },
  ];
}
