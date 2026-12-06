// The action buttons in the toolbar's middle. The sound list shows its sound
// actions with them, and a view like Groups shows its own.

import { type ComponentType, type FocusEvent, Fragment, type MouseEvent, type ReactElement, useState } from "react";
import { createPortal } from "react-dom";
import type { IconProps } from "../icons";
import type { Anchor } from "../menus/menuModel";
import styles from "./ToolButtons.module.css";

/** One button of a toolbar's actions. */
export interface ToolSpec {
  id: string;

  /** The button's text while the toolbar has room for names. */
  name: string;

  /** The hint's text, including any selection count. */
  label: string;

  /** The action's keys for the hint, like "Ctrl+E". */
  shortcut?: string;

  /** Why it can't run. The button is then disabled and its hint says why. */
  reason?: string;
  Glyph: ComponentType<IconProps>;

  /** The size of the glyph's grid in px. */
  size: number;

  /** Run the action. anchor is where a menu of it opens, below the button. */
  run(anchor: Anchor): void;
}

/** Toolbar button and hint position in window CSS pixels. */
interface Hinted {
  id: string;
  top: number;

  /** Distance from the window's right edge so longer hints grow left. */
  right: number;
}

interface ToolButtonsProps {
  /** The group's accessible name, like "Sound actions". */
  label: string;

  /** The buttons in their groups. A divider sits between two groups. */
  groups: readonly (readonly ToolSpec[])[];
}

/**
 * Render a toolbar's actions as buttons in groups.
 *
 * The buttons always sit in the same place and are disabled while they can't
 * run. Pointing at a button or focusing it shows a one-line hint at once,
 * without a tooltip's delay. Each button shows its name beside its icon while
 * the toolbar has room for every name.
 */
export function ToolButtons({ label, groups }: ToolButtonsProps): ReactElement {
  const [hinted, setHinted] = useState<Hinted | null>(null);
  const shown = groups.filter(group => group.length > 0);
  const hintedTool = hinted ? shown.flat().find(tool => tool.id === hinted.id) : undefined;

  const showHint = (id: string, button: HTMLElement | null): void => {
    setHinted(button ? hintAt(id, button) : null);
  };

  return (
    <div className={styles.tools} role="group" aria-label={label}>
      {shown.map((group, index) => (
        <Fragment key={group[0]!.id}>
          {group.map(tool => (
            <Tool key={tool.id} tool={tool} onHint={button => showHint(tool.id, button)} />
          ))}
          {index < shown.length - 1 && <span className={styles.divider} aria-hidden="true" />}
        </Fragment>
      ))}
      {hinted && hintedTool && createPortal(<Hint tool={hintedTool} at={hinted} />, document.body)}
    </div>
  );
}

/** Anchor an action's menu below the button that ran it. */
function below(button: HTMLElement): Anchor {
  const box = button.getBoundingClientRect();

  return { x: box.left, y: box.bottom + 4, above: box.top - 4 };
}

/** Position a hint below the button with their right edges aligned. */
function hintAt(id: string, button: HTMLElement): Hinted {
  const box = button.getBoundingClientRect();

  return { id, top: box.bottom + 4, right: document.documentElement.clientWidth - box.right };
}

interface ToolProps {
  tool: ToolSpec;

  /** Show the button's hint, or hide it with null. */
  onHint(button: HTMLElement | null): void;
}

function Tool({ tool, onHint }: ToolProps): ReactElement {
  const { Glyph, size } = tool;
  const disabled = tool.reason !== undefined;
  const name = tool.shortcut ? `${tool.label} (${tool.shortcut})` : tool.label;

  const onFocus = (event: FocusEvent<HTMLButtonElement>): void => {
    if (event.currentTarget.matches(":focus-visible")) {
      onHint(event.currentTarget);
    }
  };

  const onClick = (event: MouseEvent<HTMLButtonElement>): void => {
    onHint(null);
    if (!disabled) {
      tool.run(below(event.currentTarget));
    }
  };

  // aria-disabled, not disabled: the button stays focusable and still shows
  // its hint with the reason.
  return (
    <button
      type="button"
      className={styles.tool}
      aria-label={name}
      aria-description={tool.reason}
      aria-disabled={disabled || undefined}
      onMouseDown={keepFocus}
      onPointerEnter={event => onHint(event.currentTarget)}
      onPointerLeave={() => onHint(null)}
      onFocus={onFocus}
      onBlur={() => onHint(null)}
      onClick={onClick}
    >
      <Glyph width={size} height={size} />
      <span className={styles.name}>{tool.name}</span>
    </button>
  );
}

/**
 * A button's hint in one line: the action's name, then its keys. A disabled
 * button shows why it can't run where the keys would be. It mounts on the
 * body to show over the window.
 */
function Hint({ tool, at }: { tool: ToolSpec; at: Hinted }): ReactElement {
  const aside = tool.reason ?? tool.shortcut;

  return (
    <div className={styles.hint} style={{ top: at.top, right: at.right }} aria-hidden="true">
      {tool.label}
      {aside && <span className={styles.aside}>{aside}</span>}
    </div>
  );
}

/** Keep keyboard focus in the list when a toolbar button is pressed. */
const keepFocus = (event: MouseEvent): void => event.preventDefault();
