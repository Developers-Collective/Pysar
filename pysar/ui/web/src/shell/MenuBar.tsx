import type { FocusEvent, MouseEvent, ReactElement } from "react";
import { MenuIcon, MoreIcon } from "../ui/icons";
import styles from "./MenuBar.module.css";
import type { Mnemonic } from "./menuModel";
import { useMenuBar } from "./useMenuBar";

interface MenuBarProps {
  /** Receives the bar's width in px with every title showing. */
  onMeasure?(width: number): void;
}

/** Show the page menu titles and their overflow button on Windows and Linux. */
export function MenuBar({ onMeasure }: MenuBarProps): ReactElement | null {
  const {
    menus,
    mnemonics,
    bar,
    measure,
    layout,
    open,
    keyboard,
    altHeld,
    overflowIndex,
    onKeyDown,
    setKeyboard,
    openMenu,
  } = useMenuBar(onMeasure);

  if (!menus.length) {
    return null;
  }

  const underline = altHeld || keyboard;
  const titles = menus.slice(0, layout.shown);
  const hamburger = layout.overflow === "hamburger";
  const overflowTitle = hamburger ? "Application menu" : "More";
  const OverflowIcon = hamburger ? MenuIcon : MoreIcon;

  // Keep keyboard mode while the focus moves into the open menu.
  const onBlur = (event: FocusEvent<HTMLDivElement>): void => {
    const next = event.relatedTarget;
    if (next instanceof Element && next.closest("[data-app-menu]")) {
      return;
    }

    setKeyboard(false);
  };

  // Mouse down opens the menu without moving focus, as VS Code does.
  const pressTitle = (event: MouseEvent, index: number): void => {
    if (event.button !== 0) {
      return;
    }

    event.preventDefault();
    openMenu(index, false);
  };

  // Keyboard activation sends a click with detail 0.
  const clickTitle = (event: MouseEvent, index: number): void => {
    if (event.detail === 0) {
      openMenu(index, true);
    }
  };

  return (
    <div
      ref={bar}
      className={styles.bar}
      role="menubar"
      aria-label="Menu bar"
      // menuState ignores focus here so edit commands still reach the text
      // field that had focus before the menu opened.
      data-app-menu
      onKeyDown={onKeyDown}
      onBlur={onBlur}
    >
      {titles.map((menu, index) => (
        <button
          key={menu.id}
          type="button"
          role="menuitem"
          className={styles.title}
          data-menu={index}
          tabIndex={-1}
          aria-haspopup={menu.items ? "menu" : undefined}
          aria-expanded={menu.items ? open === index : undefined}
          aria-disabled={!menu.enabled || undefined}
          aria-keyshortcuts={altShortcut(mnemonics[index])}
          onMouseDown={event => pressTitle(event, index)}
          onClick={event => clickTitle(event, index)}
        >
          <Title title={menu.title} mnemonic={underline ? mnemonics[index]?.at : undefined} />
        </button>
      ))}
      {layout.overflow !== "none" && (
        <button
          type="button"
          role="menuitem"
          className={`${styles.title} ${styles.more}`}
          data-menu={overflowIndex}
          tabIndex={-1}
          aria-haspopup="menu"
          aria-expanded={open === overflowIndex}
          aria-label={overflowTitle}
          title={overflowTitle}
          onMouseDown={event => pressTitle(event, overflowIndex)}
          onClick={event => clickTitle(event, overflowIndex)}
        >
          <OverflowIcon width="16" height="16" />
        </button>
      )}
      {/* Hidden full-width titles let the bar measure which menus fit. */}
      <div ref={measure} className={styles.measure} aria-hidden="true">
        {menus.map(menu => (
          <span key={menu.id} className={styles.title}>
            {menu.title}
          </span>
        ))}
      </div>
    </div>
  );
}

function altShortcut(mnemonic: Mnemonic | null | undefined): string | undefined {
  return mnemonic ? `Alt+${mnemonic.letter.toUpperCase()}` : undefined;
}

function Title({ title, mnemonic }: { title: string; mnemonic?: number }): ReactElement {
  if (mnemonic === undefined) {
    return <>{title}</>;
  }

  return (
    <>
      {title.slice(0, mnemonic)}
      <span className={styles.mnemonic}>{title[mnemonic]}</span>
      {title.slice(mnemonic + 1)}
    </>
  );
}
