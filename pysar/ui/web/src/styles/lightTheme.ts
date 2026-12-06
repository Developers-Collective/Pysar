// Derive light appearances from dark theme CSS properties. Generated themes
// and custom colors use the same conversion.
//
// The light theme keeps the dark theme's hues. The window's chrome becomes
// pastel and the surfaces become near white. Text and controls become dark
// enough to meet WCAG AA contrast: 4.5:1 for text and 3:1 for control
// boundaries.

import {
  type ColorStop,
  darkestNeeded,
  gradient,
  hex,
  inGamut,
  type LinearGradient,
  over,
  parse,
  parseGradient,
  parseTriplet,
  type Rgb,
  toOklch,
  triplet,
  WHITE,
} from "./color";

export type ThemeProperties = Record<string, string>;

// WCAG AA contrast ratios for text and control boundaries.
const TEXT = 4.5;
const PARTS = 3;

// Extra contrast to cover rounding the final channels to 8 bits.
const MARGIN = 0.08;

// A 16% tint covers colored text on badges and selected rows.
const TINT = 0.16;

// The OKLCH lightness of the light surfaces. Popups are the lightest, the
// window's top the darkest.
const SURFACE = {
  popup: 0.995,
  background: 0.982,
  panel: 0.972,
  header: 0.958,
  active: 0.92,
  divider: 0.87,
} as const;

/** Derive light CSS properties such as { "--shell-background": "#faf8fd" }. */
export function lightThemeProperties(dark: ThemeProperties): ThemeProperties {
  const read = (name: string) => {
    const value = dark[name];
    if (value === undefined) {
      throw new Error(`the theme has no ${name}`);
    }

    return value;
  };

  // The dark theme's tint gives the light surfaces their shared hue.
  const [, tintChroma, hue] = toOklch(parseTriplet(read("--shell-tint-rgb")));
  const neutral = (lightness: number, chroma: number) => inGamut(lightness, Math.min(tintChroma, chroma), hue);

  const background = neutral(SURFACE.background, 0.006);
  const header = neutral(SURFACE.header, 0.012);
  const popup = neutral(SURFACE.popup, 0.004);
  const panel = neutral(SURFACE.panel, 0.01);
  const active = neutral(SURFACE.active, 0.035);
  const tint = neutral(0.34, 0.04);

  // The chrome is pale enough to blend into the content that it surrounds.
  const chrome = parseGradient(read("--shell-chrome"));
  const chromeStops = pastelStops(chrome, 0.935, 0.15, 0.04);

  // Most text sits on the content's surfaces. The chrome's text is muted and
  // gets its own check below.
  const surfaces = [background, header, popup, panel];
  const onSurfaces = () => surfaces;

  // Colored text also appears on a tint of its own color in sound kind badges.
  const onTints = (candidate: Rgb) => [...surfaces, over(candidate, TINT, header), over(candidate, TINT, background)];

  // Keep enough chroma as the text darkens so amber does not become brown.
  const textColor = (color: Rgb) => {
    const [, chroma, ownHue] = toOklch(color);
    return darkestNeeded(Math.max(chroma, 0.14), ownHue, TEXT + MARGIN, onTints);
  };

  // The accent must contrast with white text and with the content surfaces.
  const accentColor = (color: Rgb) => {
    const [, chroma, ownHue] = toOklch(color);
    return darkestNeeded(chroma, ownHue, TEXT + MARGIN, () => [...surfaces, WHITE]);
  };
  const accent = accentColor(parseTriplet(read("--accent-rgb")));
  const accent2 = accentColor(parseTriplet(read("--accent-2-rgb")));
  const accentMid = accentColor(parse(read("--accent-mid")));

  // The color of text on the accent's tints, like on a pressed toggle.
  const [, accentChroma, accentHue] = toOklch(accent);
  const onAccentTints = () => [...surfaces, over(accent, TINT, header)];
  const accentText = darkestNeeded(accentChroma, accentHue, TEXT + MARGIN, onAccentTints);

  // Selection outlines need the control contrast ratio rather than text's.
  const outline = parseGradient(read("--shell-selection-outline"));
  const outlineStops = outline.stops.map(stop => {
    const [, chroma, ownHue] = toOklch(stop.color);
    return { color: darkestNeeded(chroma, ownHue, PARTS + MARGIN, onSurfaces), at: stop.at };
  });

  const foreground = neutral(0.24, 0.02);

  // Muted text appears on the chrome as well as the content.
  const bars = chromeStops.map(stop => stop.color);
  const muted = darkestNeeded(Math.min(tintChroma, 0.03), hue, TEXT + MARGIN, () => [...surfaces, ...bars, active]);

  return {
    "--shell-chrome": gradient(chrome.angle, chromeStops),
    "--shell-selection-outline": gradient(outline.angle, outlineStops),
    "--shell-background": hex(background),
    "--shell-foreground": hex(foreground),
    "--shell-divider": hex(neutral(SURFACE.divider, 0.02)),
    "--shell-header": hex(header),
    "--shell-popup": hex(popup),
    "--shell-panel": hex(panel),
    "--shell-tint-rgb": triplet(tint),
    "--shell-search": "rgb(255 255 255 / 80%)",
    "--shell-search-hover": `rgb(${triplet(tint)} / 8%)`,
    "--shell-search-active": hex(active),
    "--shell-search-border": `rgb(${triplet(tint)} / 24%)`,
    "--shell-search-muted": hex(muted),
    "--shell-search-focus": hex(accent),
    "--shell-good": hex(textColor(parse(read("--shell-good")))),
    "--shell-error": hex(textColor(parse(read("--shell-error")))),
    "--shell-dirty": hex(accent2),
    "--accent-rgb": triplet(accent),
    "--accent-2-rgb": triplet(accent2),
    "--accent-mid": hex(accentMid),
    "--accent-text": hex(accentText),
    "--on-accent": "#ffffff",
    "--primary-rgb": triplet(accent),
    "--kind-seq-rgb": triplet(textColor(parseTriplet(read("--kind-seq-rgb")))),
    "--kind-wave-rgb": triplet(textColor(parseTriplet(read("--kind-wave-rgb")))),
    "--kind-strm-rgb": triplet(textColor(parseTriplet(read("--kind-strm-rgb")))),
    "--warning-rgb": triplet(textColor(parseTriplet(read("--warning-rgb")))),
  };
}

/**
 * Turn a dark gradient's stops into pastel stops around an OKLCH lightness.
 *
 * Stops keep their hue. A stop's distance from the gradient's average
 * lightness is scaled by spread, and its chroma is capped at chroma.
 */
function pastelStops(dark: LinearGradient, lightness: number, spread: number, chroma: number): ColorStop[] {
  let total = 0;
  for (const stop of dark.stops) {
    total += toOklch(stop.color)[0];
  }

  const average = total / dark.stops.length;

  return dark.stops.map(stop => {
    const [own, ownChroma, ownHue] = toOklch(stop.color);
    const color = inGamut(lightness + (own - average) * spread, Math.min(ownChroma, chroma), ownHue);
    return { color, at: stop.at };
  });
}
