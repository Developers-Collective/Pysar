import { type RefObject, useEffect } from "react";
import { closeAppMenu, getAppMenu } from "../core/menuState";

interface MenuKeys {
  bar: RefObject<HTMLDivElement | null>;
  order(): number[];
  leave(): void;
  focusTitle(index: number): void;
  mnemonicIndex(event: KeyboardEvent): number | null;
  openMenu(index: number, fromKeyboard: boolean): void;
  setAltHeld(held: boolean): void;
}

/** Connect Alt and F10 to menu focus for the lifetime of the menu bar. */
export function useMenuKeys({ bar, order, leave, focusTitle, mnemonicIndex, openMenu, setAltHeld }: MenuKeys): void {
  // Alt alone and F10 toggle menu focus. Alt with a letter opens that menu.
  useEffect(() => {
    // True while Alt is down with no other key pressed since.
    let alone = false;

    function toggle(): void {
      if (getAppMenu()?.bar) {
        closeAppMenu();
      } else if (bar.current?.contains(document.activeElement)) {
        leave();
      } else if (order().length) {
        focusTitle(order()[0]!);
      }
    }

    function onKeyDown(event: KeyboardEvent): void {
      if (event.key === "Alt") {
        if (!event.repeat) {
          alone = !event.ctrlKey && !event.shiftKey && !event.metaKey;
        }

        setAltHeld(true);
        return;
      }

      alone = false;
      if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.shiftKey) {
        return;
      }

      if (event.key === "F10" && !event.altKey) {
        event.preventDefault();
        toggle();
        return;
      }

      if (!event.altKey) {
        return;
      }

      const index = mnemonicIndex(event);
      if (index === null) {
        return;
      }

      event.preventDefault();
      openMenu(index, true);
    }

    function onKeyUp(event: KeyboardEvent): void {
      if (event.key !== "Alt") {
        return;
      }

      setAltHeld(false);
      if (!alone) {
        return;
      }

      alone = false;
      event.preventDefault();
      toggle();
    }

    function reset(): void {
      alone = false;
      setAltHeld(false);
    }

    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("pointerdown", reset, true);
    window.addEventListener("blur", reset);

    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("pointerdown", reset, true);
      window.removeEventListener("blur", reset);
    };
  }, []);
}
