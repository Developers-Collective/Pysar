import { type RefObject, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { parseQuery } from "../../core/search/soundSearch";
import {
  commandContext,
  commandRevision,
  refreshCommandContext,
  subscribeCommands,
} from "../../features/soundActions/commandContext";
import { paletteCommands, runCommand } from "../commands/commands";
import { commandRowsFor, enabledRows } from "./commandSearch";
import { registerSearchField } from "./searchFocus";
import type { CommandRow } from "./searchTypes";

interface CommandSearchOptions {
  draft: string;
  query: string;
  disabled: boolean;
  focused: boolean;
  input: RefObject<HTMLInputElement | null>;
  setDraft(text: string): void;
  leave(): void;
}

/** The command palette selection, independent of the archive query. */
export interface CommandSearch {
  commanding: boolean;

  /** The row moved to with the arrow keys or the pointer, or -1. */
  commandActive: number;
  setCommandActive(index: number): void;
  commandRows: (CommandRow & { disabled: boolean })[];

  /** Indexes of the rows whose command can run. */
  commandChoices: number[];

  /** The active row while its command can run, or else the first such row. */
  commandHighlighted: number;
  commandsShown: boolean;
  moveCommand(step: number): void;
  pickCommand(row: CommandRow): void;

  /** Leave command mode and show the tab's search in the field again. */
  stopCommands(): void;
}

/** Keep command mode separate from the archive's saved search query. */
export function useSearchCommands({
  draft,
  query,
  disabled,
  focused,
  input,
  setDraft,
  leave,
}: CommandSearchOptions): CommandSearch {
  // A leading ">" enters command mode. The remaining text finds commands.
  const commanding = draft.startsWith(">");
  const [commandActive, setCommandActive] = useState(-1);

  // Wait until command mode enables the field before focusing it.
  const focusCommands = useRef(false);

  // Render again when the host's command states arrive or the targets change.
  useSyncExternalStore(subscribeCommands, commandRevision);

  // Registered Find and Commands callbacks use this ref to read the latest
  // disabled state without resubscribing.
  const disabledNow = useRef(disabled);
  disabledNow.current = disabled;

  useEffect(() => {
    return registerSearchField({
      focus() {
        if (disabledNow.current) {
          return false;
        }

        input.current?.focus();
        input.current?.select();
        return true;
      },
      commands() {
        setDraft(">");
        setCommandActive(-1);
        refreshCommandContext();
        focusCommands.current = true;
      },
    });
  }, []);

  useLayoutEffect(() => {
    const element = input.current;
    if (!focusCommands.current || !element || element.disabled) {
      return;
    }

    focusCommands.current = false;
    element.focus();
    element.setSelectionRange(element.value.length, element.value.length);
  });

  // Matching commands appear best first. Disabled commands explain why.
  const now = commanding && focused ? commandContext() : null;
  const commandRows = now ? commandRowsFor(draft.slice(1), now, paletteCommands(now)) : [];
  const commandChoices = enabledRows(commandRows);
  const commandHighlighted = commandChoices.includes(commandActive) ? commandActive : (commandChoices[0] ?? -1);
  const commandsShown = Boolean(now);

  function stopCommands(): void {
    setDraft(parseQuery(query).text);
    setCommandActive(-1);
  }

  function moveCommand(step: number): void {
    if (!commandChoices.length) {
      return;
    }

    const at = commandChoices.indexOf(commandHighlighted);
    const next = (at + step + commandChoices.length) % commandChoices.length;
    setCommandActive(commandChoices[next]!);
  }

  // Restore focus to the previous control before the command runs.
  function pickCommand(row: CommandRow): void {
    stopCommands();
    leave();
    runCommand(row.id);
  }

  return {
    commanding,
    commandActive,
    setCommandActive,
    commandRows,
    commandChoices,
    commandHighlighted,
    commandsShown,
    moveCommand,
    pickCommand,
    stopCommands,
  };
}
