import { useLayoutEffect, useRef } from "react";
import type { Renaming, SoundNameEditor } from "../soundActions/soundActionTypes";
import { renameLabel } from "./listWords";

/**
 * The text field that a sound's name turns into while it's renamed. The list's
 * Name cell shows it, and so does Details' title.
 *
 * Enter renames the sound and Esc keeps the old name. When the field loses
 * focus, a changed name without an error renames the sound. Any other name
 * is dropped. The field takes focus when it appears, with the whole name
 * selected.
 */
export function NameField({
  renaming,
  edit,
  className,
}: {
  renaming: Renaming;
  edit: SoundNameEditor;
  className: string | undefined;
}) {
  const field = useRef<HTMLInputElement>(null);

  useLayoutEffect(() => {
    field.current?.focus();
    field.current?.select();
  }, [renaming.soundId]);

  const errorId = `rename-error-${renaming.soundId}`;

  return (
    <input
      ref={field}
      className={className}
      value={renaming.value}
      spellCheck={false}
      autoComplete="off"
      aria-label={renameLabel(renaming.original)}
      aria-invalid={renaming.error ? true : undefined}
      aria-describedby={renaming.error ? errorId : undefined}
      onChange={event => edit.change(event.target.value)}
      onPointerDown={event => event.stopPropagation()}
      onClick={event => event.stopPropagation()}
      onDoubleClick={event => event.stopPropagation()}
      onKeyDown={event => {
        event.stopPropagation();
        if (event.key === "Enter") {
          event.preventDefault();
          edit.commit();
        } else if (event.key === "Escape") {
          event.preventDefault();
          edit.cancel();
        }
      }}
      onBlur={() => {
        if (renaming.value !== renaming.original && !renaming.error) {
          edit.commit();
        } else {
          edit.cancel();
        }
      }}
    />
  );
}
