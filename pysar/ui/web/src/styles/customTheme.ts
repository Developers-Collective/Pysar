// Build the custom theme from the three colors of its chrome gradient. The
// light appearance comes from the dark properties, the same way as for the
// built-in themes.
//
// OKLCH keeps the accents and selection outline similarly bright across hues.

import { BLACK, darkestNeeded, hex, mix, parse, type Rgb, relight, toOklch, triplet, WHITE } from "./color";
import { lightThemeProperties } from "./lightTheme";

/** Six-digit hex colors at the gradient's start, middle and end. */
export type Gradient = readonly [string, string, string];
export type ColorMode = "light" | "dark";

/**
 * Derive custom CSS properties such as { "--shell-background": "#16151d" }.
 * Callers apply these as inline styles because the page's CSP blocks added
 * stylesheets. The default mode is dark.
 */
export function customThemeProperties(gradient: Gradient, mode: ColorMode = "dark"): Record<string, string> {
  const dark = darkProperties(gradient);
  return mode === "light" ? lightThemeProperties(dark) : dark;
}

function darkProperties(gradient: Gradient): Record<string, string> {
  const start = parse(gradient[0]);
  const middle = parse(gradient[1]);
  const end = parse(gradient[2]);

  const background = mix(middle, parse("#121214"), 0.09);
  const header = mix(middle, parse("#18181f"), 0.11);
  const popup = mix(middle, parse("#1f1f28"), 0.16);

  // The chrome shows the picked colors a shade darker, so text stays readable
  // on it and the colors do not glare.
  const chrome = (color: Rgb) => hex(mix(color, BLACK, 0.73));
  const accent = relight(start, 0.74, 0.12);
  const accentMiddle = relight(middle, 0.74, 0.12);
  const accentEnd = relight(end, 0.74, 0.12);

  // Primary buttons fill with a deep shade of the start color under white
  // text. That text needs 4.5:1, plus a margin for rounding to 8 bits. A
  // near-gray start stays gray, like the accent.
  const [, startChroma, startHue] = toOklch(start);
  const primaryChroma = startChroma < 0.02 ? startChroma : Math.max(startChroma, 0.14);
  const primary = darkestNeeded(primaryChroma, startHue, 4.58, () => [WHITE]);

  const chromeCss = `linear-gradient(90deg, ${chrome(start)} 0%, ${chrome(middle)} 50%, ${chrome(end)} 100%)`;
  const outlineCss = `linear-gradient(100deg, ${hex(accent)} 0%, ${hex(accentMiddle)} 45%, ${hex(accentEnd)} 100%)`;

  return {
    "--shell-chrome": chromeCss,
    "--shell-selection-outline": outlineCss,
    "--shell-background": hex(background),
    "--shell-foreground": "#eceaf4",
    "--shell-divider": hex(mix(middle, parse("#2f2f3a"), 0.3)),
    "--shell-header": hex(header),
    "--shell-popup": hex(popup),
    "--shell-panel": hex(mix(popup, header, 0.5)),
    "--shell-tint-rgb": triplet(relight(middle, 0.85, 0.04)),
    "--shell-search": "rgb(10 10 22 / 35%)",
    "--shell-search-hover": "rgb(255 255 255 / 8%)",
    "--shell-search-active": hex(mix(middle, parse("#1e1e28"), 0.3)),
    "--shell-search-border": "rgb(255 255 255 / 11%)",
    "--shell-search-muted": hex(relight(middle, 0.79, 0.03)),
    "--shell-search-focus": hex(accent),
    "--shell-good": "#6fdc9c",
    "--shell-error": "#ff7b86",
    "--shell-dirty": hex(accentEnd),
    "--accent-rgb": triplet(accent),
    "--accent-2-rgb": triplet(accentEnd),
    "--accent-mid": hex(accentMiddle),
    "--accent-text": hex(relight(start, 0.9, 0.05)),
    "--on-accent": hex(relight(start, 0.22, 0.06)),
    "--primary-rgb": triplet(primary),
    "--kind-seq-rgb": "205 160 255",
    "--kind-wave-rgb": "126 221 204",
    "--kind-strm-rgb": "240 190 130",
    "--warning-rgb": "255 170 150",
  };
}
