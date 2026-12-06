// Color conversion and contrast calculations for custom and light themes.
// The helpers work with sRGB channels and OKLCH lightness, chroma and hue.
//
// OKLCH keeps perceived lightness similar across hues. That lets dark blue
// and dark yellow produce accents with similar brightness.

/** Red, green and blue sRGB channels. Each channel is from 0 to 1. */
export type Rgb = [number, number, number];

/** A color stop of a linear gradient. An empty at means no position. */
export interface ColorStop {
  color: Rgb;
  at: string;
}

/** The angle and color stops of a CSS linear-gradient(). */
export interface LinearGradient {
  angle: string;
  stops: ColorStop[];
}

/** Convert a six-digit hex color such as "#ff8000" to sRGB channels. */
export function parse(hex: string): Rgb {
  const value = Number.parseInt(hex.slice(1), 16);
  return [((value >> 16) & 0xff) / 255, ((value >> 8) & 0xff) / 255, (value & 0xff) / 255];
}

/** Convert a theme's RGB triplet such as "255 128 0" to sRGB channels. */
export function parseTriplet(text: string): Rgb {
  const [red = 0, green = 0, blue = 0] = text
    .trim()
    .split(/\s+/)
    .map(channel => Number(channel) / 255);

  return [red, green, blue];
}

const clamp = (channel: number) => Math.min(1, Math.max(0, channel));
const byte = (channel: number) => Math.round(clamp(channel) * 255);

/** Format sRGB channels as a six-digit hex color such as "#ff8000". */
export function hex(rgb: Rgb): string {
  const digits = rgb.map(channel => byte(channel).toString(16).padStart(2, "0"));
  return `#${digits.join("")}`;
}

/** Format sRGB channels as a theme's RGB triplet such as "255 128 0". */
export function triplet(rgb: Rgb): string {
  return rgb.map(byte).join(" ");
}

/**
 * Blend two colors in sRGB. An amount of 1 gives color and 0 gives other.
 * Python mixes the native window background the same way.
 */
export function mix(color: Rgb, other: Rgb, amount: number): Rgb {
  const blend = (one: number, two: number) => one * amount + two * (1 - amount);
  return [blend(color[0], other[0]), blend(color[1], other[1]), blend(color[2], other[2])];
}

/** Blend color at alpha opacity over the opaque background under. */
export const over = (color: Rgb, alpha: number, under: Rgb): Rgb => mix(color, under, alpha);

export const BLACK: Rgb = [0, 0, 0];
export const WHITE: Rgb = [1, 1, 1];

// OKLab, after Bjorn Ottosson (https://bottosson.github.io/posts/oklab/).
function toLinear(channel: number): number {
  return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
}

function fromLinear(channel: number): number {
  return channel <= 0.0031308 ? channel * 12.92 : 1.055 * Math.max(0, channel) ** (1 / 2.4) - 0.055;
}

/** Convert sRGB to [lightness, chroma, hue in radians]. */
export function toOklch([red, green, blue]: Rgb): [number, number, number] {
  const r = toLinear(red);
  const g = toLinear(green);
  const b = toLinear(blue);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const lightness = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  const a = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const bb = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;

  return [lightness, Math.hypot(a, bb), Math.atan2(bb, a)];
}

/** Convert OKLCH to sRGB. Hue is in radians. Channels may be outside 0 to 1. */
export function fromOklch(lightness: number, chroma: number, hue: number): Rgb {
  const a = chroma * Math.cos(hue);
  const b = chroma * Math.sin(hue);
  const l = (lightness + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (lightness - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (lightness - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const red = 4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s;
  const green = -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s;
  const blue = -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s;

  return [fromLinear(red), fromLinear(green), fromLinear(blue)];
}

/**
 * Convert OKLCH to sRGB and reduce chroma as needed to fit the sRGB gamut.
 * Hue is in radians.
 */
export function inGamut(lightness: number, chroma: number, hue: number): Rgb {
  let target = chroma;
  for (let step = 0; step < 24; step++) {
    const rgb = fromOklch(lightness, target, hue);
    if (rgb.every(channel => channel >= -0.001 && channel <= 1.001)) {
      return rgb;
    }

    target *= 0.9;
  }

  return fromOklch(lightness, 0, hue);
}

/**
 * Give a color a new OKLCH lightness while keeping its hue. Chroma starts at
 * the greater of the source's chroma and the requested value. It is then
 * reduced as needed to fit sRGB. Near-gray colors stay near gray.
 */
export function relight(color: Rgb, lightness: number, chroma: number): Rgb {
  const [, ownChroma, hue] = toOklch(color);
  const target = ownChroma < 0.02 ? ownChroma : Math.max(ownChroma, chroma);

  return inGamut(lightness, target, hue);
}

/** WCAG 2 relative luminance from 0 for black to 1 for white. */
export function luminance([red, green, blue]: Rgb): number {
  const linear = (channel: number) => toLinear(clamp(channel));
  return 0.2126 * linear(red) + 0.7152 * linear(green) + 0.0722 * linear(blue);
}

/** WCAG 2 contrast ratio from 1 for equal colors to 21 for black and white. */
export function contrast(one: Rgb, other: Rgb): number {
  const first = luminance(one);
  const second = luminance(other);
  const light = Math.max(first, second);
  const dark = Math.min(first, second);

  return (light + 0.05) / (dark + 0.05);
}

/**
 * Find the lightest tested color that reaches ratio against every background.
 * Lightness is tested from 0.8 down to 0.15, and 0.15 is used if none passes.
 * Hue is in radians.
 *
 * The against callback returns the backgrounds for each candidate color. It
 * can blend the candidate into a background to check text on a tinted fill.
 */
export function darkestNeeded(chroma: number, hue: number, ratio: number, against: (candidate: Rgb) => Rgb[]): Rgb {
  for (let lightness = 0.8; lightness > 0.15; lightness -= 0.005) {
    const candidate = inGamut(lightness, chroma, hue);
    if (against(candidate).every(surface => contrast(candidate, surface) >= ratio)) {
      return candidate;
    }
  }

  return inGamut(0.15, chroma, hue);
}

const LINEAR_GRADIENT = /linear-gradient\(\s*([^,]+),([\s\S]*)\)\s*$/;
const HEX_STOP = /(#[0-9a-fA-F]{6})\s*([\d.]+%)?/g;

/**
 * Read the angle and color stops of a CSS linear-gradient(). Colors must use
 * six-digit hex values. Positions are percentages or omitted. An omitted
 * position becomes an empty string in the stop's at field.
 */
export function parseGradient(text: string): LinearGradient {
  const match = LINEAR_GRADIENT.exec(text.trim());
  if (!match) {
    throw new Error(`not a linear-gradient(): ${text}`);
  }

  const [, angle = "", body = ""] = match;
  const stops = [...body.matchAll(HEX_STOP)].map(stop => ({ color: parse(stop[1]!), at: stop[2] ?? "" }));

  return { angle: angle.trim(), stops };
}

/**
 * Format color stops as CSS such as "linear-gradient(90deg, #ff0000, #0000ff)".
 */
export function gradient(angle: string, stops: readonly ColorStop[]): string {
  const colors = stops.map(stop => `${hex(stop.color)} ${stop.at}`.trimEnd());

  return `linear-gradient(${angle}, ${colors.join(", ")})`;
}
