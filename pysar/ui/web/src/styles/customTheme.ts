// The custom color theme. Every theme property (see styles/themes/kamek.css) is derived from
// the three title bar gradient colors.
//
// Derived colors keep the source hue. Light ones (accents, selection outline) are made in OKLCH
// because equal lightness there looks equally light in every hue. A dark blue and a dark yellow
// then both give an accent that reads on the background.

export type Gradient = readonly [string, string, string];

type Rgb = [number, number, number]; // sRGB, 0 to 1

function parse(hex: string): Rgb {
  const value = Number.parseInt(hex.slice(1), 16);
  return [(value >> 16 & 0xff) / 255, (value >> 8 & 0xff) / 255, (value & 0xff) / 255];
}

function hex(rgb: Rgb): string {
  return `#${rgb.map((channel) => Math.round(Math.min(1, Math.max(0, channel)) * 255).toString(16).padStart(2, "0")).join("")}`;
}

function triplet(rgb: Rgb): string {
  return rgb.map((channel) => Math.round(Math.min(1, Math.max(0, channel)) * 255)).join(" ");
}

/** Linear mix with `amount` of color. Python mixes the window background the same way. */
function mix(color: Rgb, other: Rgb, amount: number): Rgb {
  return color.map((channel, index) => channel * amount + other[index]! * (1 - amount)) as Rgb;
}

const BLACK: Rgb = [0, 0, 0];

// OKLab, after Björn Ottosson (https://bottosson.github.io/posts/oklab/)
function toLinear(channel: number): number {
  return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
}

function fromLinear(channel: number): number {
  return channel <= 0.0031308 ? channel * 12.92 : 1.055 * channel ** (1 / 2.4) - 0.055;
}

function toOklch([red, green, blue]: Rgb): [number, number, number] {
  const [r, g, b] = [red, green, blue].map(toLinear) as Rgb;
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const lightness = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  const a = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const bb = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return [lightness, Math.hypot(a, bb), Math.atan2(bb, a)];
}

function fromOklch(lightness: number, chroma: number, hue: number): Rgb {
  const a = chroma * Math.cos(hue);
  const b = chroma * Math.sin(hue);
  const l = (lightness + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (lightness - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (lightness - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ].map(fromLinear) as Rgb;
}

/** The color's hue at a new lightness with at least `chroma`, reduced until it fits sRGB. Grays stay gray. */
function relight(color: Rgb, lightness: number, chroma: number): Rgb {
  const [, ownChroma, hue] = toOklch(color);
  let target = ownChroma < 0.02 ? ownChroma : Math.max(ownChroma, chroma);
  for (let step = 0; step < 24; step++) {
    const rgb = fromOklch(lightness, target, hue);
    if (rgb.every((channel) => channel >= -0.001 && channel <= 1.001)) return rgb;
    target *= 0.9;
  }
  return fromOklch(lightness, 0, hue);
}

/** The custom theme's CSS properties. Callers set them as inline styles because the page's CSP
    blocks added stylesheets. */
export function customThemeProperties(gradient: Gradient): Record<string, string> {
  const [start, middle, end] = gradient.map(parse) as [Rgb, Rgb, Rgb];
  const toolbar = (color: Rgb) => hex(mix(color, BLACK, 0.73));
  const background = mix(middle, parse("#121214"), 0.09);
  const header = mix(middle, parse("#18181f"), 0.11);
  const popup = mix(middle, parse("#1f1f28"), 0.16);
  const accent = relight(start, 0.74, 0.12);
  const accentMiddle = relight(middle, 0.74, 0.12);
  const accentEnd = relight(end, 0.74, 0.12);

  return {
    "--shell-titlebar": `linear-gradient(110deg, ${gradient[0]} 0%, ${gradient[1]} 50%, ${gradient[2]} 100%)`,
    "--shell-toolbar": `linear-gradient(90deg, ${toolbar(start)} 0%, ${toolbar(middle)} 50%, ${toolbar(end)} 100%)`,
    "--shell-selection-outline": `linear-gradient(100deg, ${hex(accent)} 0%, ${hex(accentMiddle)} 45%, ${hex(accentEnd)} 100%)`,
    "--shell-background": hex(background),
    "--shell-foreground": "#eceaf4",
    "--shell-divider": hex(mix(middle, parse("#2f2f3a"), 0.3)),
    "--shell-header": hex(header),
    "--shell-popup": hex(popup),
    "--shell-panel": `linear-gradient(110deg, ${hex(popup)}, ${hex(header)})`,
    "--shell-tint-rgb": triplet(relight(middle, 0.85, 0.04)),
    "--shell-search": "rgb(10 10 22 / 35%)",
    "--shell-search-hover": "rgb(255 255 255 / 8%)",
    "--shell-search-active": hex(mix(middle, parse("#1e1e28"), 0.3)),
    "--shell-search-border": "rgb(255 255 255 / 11%)",
    "--shell-search-muted": hex(relight(middle, 0.79, 0.03)),
    "--shell-search-focus": hex(accent),
    "--shell-safe-mode-on": "#6fdc9c",
    "--shell-safe-mode-off": "#ff7b86",
    "--shell-dirty": hex(accentEnd),
    "--accent-rgb": triplet(accent),
    "--accent-2-rgb": triplet(accentEnd),
    "--accent-mid": hex(accentMiddle),
    "--accent-text": hex(relight(start, 0.9, 0.05)),
    "--on-accent": hex(relight(start, 0.22, 0.06)),
    "--kind-seq-rgb": "205 160 255",
    "--kind-wave-rgb": "126 221 204",
    "--kind-strm-rgb": "240 190 130",
    "--warning-rgb": "255 170 150",
  };
}
