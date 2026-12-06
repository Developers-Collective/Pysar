import type { CSSProperties, ReactElement } from "react";
import type { Settings } from "../../../shared/settings";
import { useColorMode } from "../../core/settings/settings";
import { type ColorMode, customThemeProperties } from "../../styles/customTheme";
import styles from "./ThemePreview.module.css";

/** The attributes that give an element a theme's colors. */
interface ThemeScope {
  "data-color-theme": string;
  "data-color-mode": ColorMode;
  style: CSSProperties | undefined;
}

/**
 * Show a theme's colors on a miniature Pysar window, in the page's light or
 * dark mode: the chrome with its title strip and sidebar around the island,
 * rows of sounds in the kind colors and the primary color in a corner.
 *
 * Pass custom with the custom theme's gradient. The theme's other colors are
 * derived from it.
 */
export function ThemePreview({ id, custom }: { id: string; custom?: Settings["customGradient"] }): ReactElement {
  const scope = useThemeScope(id, custom);

  return (
    <span className={styles.window} {...scope} aria-hidden="true">
      <span className={styles.dots} />
      <span className={styles.rail} />
      <span className={styles.island}>
        <span data-kind="seq" />
        <span data-kind="wave" />
        <span data-kind="strm" />
      </span>
    </span>
  );
}

/**
 * Return the attributes that give an element a theme's colors.
 *
 * data-color-theme scopes the theme's properties to the element, and
 * data-color-mode picks the theme's light or dark colors to match the page.
 * The custom theme's properties go in style.
 */
function useThemeScope(id: string, custom?: Settings["customGradient"]): ThemeScope {
  const mode = useColorMode();

  return {
    "data-color-theme": id,
    "data-color-mode": mode,
    style: custom ? (customThemeProperties(custom, mode) as CSSProperties) : undefined,
  };
}
