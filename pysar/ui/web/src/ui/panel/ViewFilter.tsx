import type { KeyboardEvent, ReactElement } from "react";
import { SearchIcon } from "../icons";
import styles from "./ViewFilter.module.css";

interface ViewFilterProps {
  value: string;

  /** The field's placeholder, like "Filter groups". */
  placeholder: string;

  /** The field's accessible name. It may say more than the placeholder. */
  label: string;
  onChange(value: string): void;

  /** Move the focus into the view's list, on the Down arrow. */
  onDown(): void;
}

/** A view's recessed filter field for its header. Escape clears the text. */
export function ViewFilter({ value, placeholder, label, onChange, onDown }: ViewFilterProps): ReactElement {
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
    if (event.key === "Escape" && value) {
      event.preventDefault();
      event.stopPropagation();
      onChange("");
    }

    if (event.key === "ArrowDown") {
      event.preventDefault();
      onDown();
    }
  };

  return (
    <label className={styles.filter}>
      <SearchIcon />
      <input
        type="search"
        value={value}
        placeholder={placeholder}
        aria-label={label}
        spellCheck={false}
        onChange={event => onChange(event.target.value)}
        onKeyDown={onKeyDown}
      />
    </label>
  );
}
