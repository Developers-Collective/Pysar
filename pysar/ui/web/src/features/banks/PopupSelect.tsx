import { useId } from "react";
import { createPortal } from "react-dom";
import { SmallChevronDownIcon } from "../../ui/icons";
import { ContextMenu, type ContextMenuItem } from "../../ui/menus/ContextMenu";
import popup from "./PopupButton.module.css";
import { usePopupButton } from "./usePopupButton";

/**
 * A pop-up button in place of a native select. The button shows the picked
 * choice. A click opens a menu with one line per choice and a check on the
 * picked one. A value that isn't among the choices shows as itself.
 *
 * name is the accessible name, like "Release". Pass labelId too when a
 * visible label names the button. value null shows placeholder with no
 * choice checked, like "Mixed" for regions that differ.
 */
export function PopupSelect<T extends number | string>({
  name,
  labelId,
  value,
  choices,
  placeholder = "",
  disabled,
  title,
  className,
  onChange,
}: {
  name: string;
  labelId?: string;
  value: T | null;
  choices: readonly (readonly [T, string])[];
  placeholder?: string;
  disabled?: boolean;
  title?: string;
  className?: string;
  onChange(value: T): void;
}) {
  const menu = usePopupButton();
  const id = useId();
  const picked = choices.find(([each]) => each === value);
  const items: ContextMenuItem[] = choices.map(([each, text]) => ({
    title: text,
    checked: each === value,
    run: () => onChange(each),
  }));

  // The menu goes to the body. Inside a settings form, Details' style for the
  // form's buttons would give its items a border and a fill.
  return (
    <>
      {!labelId && (
        <span id={`${id}-name`} hidden>
          {name}
        </span>
      )}
      <button
        ref={menu.trigger}
        type="button"
        className={className ? `${popup.button} ${className}` : popup.button}
        aria-labelledby={`${labelId ?? `${id}-name`} ${id}-value`}
        aria-haspopup="menu"
        aria-expanded={menu.anchor !== null}
        title={title}
        disabled={disabled}
        onClick={menu.open}
      >
        <span id={`${id}-value`} className={popup.value}>
          {value === null ? placeholder : (picked?.[1] ?? String(value))}
        </span>
        <SmallChevronDownIcon />
      </button>
      {menu.anchor &&
        createPortal(
          <ContextMenu
            x={menu.anchor.x}
            y={menu.anchor.y}
            above={menu.anchor.above}
            label={name}
            items={items}
            onClose={menu.close}
          />,
          document.body,
        )}
    </>
  );
}
