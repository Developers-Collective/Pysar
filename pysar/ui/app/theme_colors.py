import math

Rgb = tuple[float, float, float]

# Light background values for OKLCH lightness and maximum chroma. Keep in sync
# with SURFACE.background in lightTheme.ts.
LIGHT_BACKGROUND = (0.982, 0.006)


def custom_background(middle: int, dark: bool) -> int:
    """Return the custom theme's --shell-background as 0xRRGGBB.

    Args:
        middle: The middle color of the theme's gradient as 0xRRGGBB.
        dark: Select the dark background when True and the light background
            otherwise.
    """
    if dark:
        # Dark surfaces mix 9% of the gradient's middle color into near black.
        return _mix(middle, 0x121214, 0.09)

    # Light surfaces use the hue of the dark theme's tint after rounding to
    # 8-bit channels.
    color = _rgb(middle)
    tint = _relight(color, 0.85, 0.04)
    tint = _rounded(tint)
    _, chroma, hue = _to_oklch(tint)
    lightness, most = LIGHT_BACKGROUND
    background = _in_gamut(lightness, min(chroma, most), hue)
    return _int(background)


def _mix(color: int, other: int, amount: float) -> int:
    """Blend `amount` (0-1) of color into other per channel, both 0xRRGGBB."""
    channels = []
    for shift in (16, 8, 0):
        channel = color >> shift & 0xFF
        other_channel = other >> shift & 0xFF
        channels.append(round(channel * amount + other_channel * (1 - amount)))

    red, green, blue = channels
    return red << 16 | green << 8 | blue


def _rgb(color: int) -> Rgb:
    return (color >> 16 & 0xFF) / 255, (color >> 8 & 0xFF) / 255, (color & 0xFF) / 255


def _channel(value: float) -> int:
    # Match JavaScript's Math.round when converting colors to 8-bit channels.
    # Python's round() handles halfway values differently.
    return math.floor(min(1.0, max(0.0, value)) * 255 + 0.5)


def _rounded(rgb: Rgb) -> Rgb:
    return tuple(_channel(value) / 255 for value in rgb)  # type: ignore[return-value]


def _int(rgb: Rgb) -> int:
    red, green, blue = (_channel(value) for value in rgb)
    return red << 16 | green << 8 | blue


def _to_linear(channel: float) -> float:
    if channel <= 0.04045:
        return channel / 12.92

    return ((channel + 0.055) / 1.055) ** 2.4


def _from_linear(channel: float) -> float:
    if channel <= 0.0031308:
        return channel * 12.92

    return 1.055 * max(0.0, channel) ** (1 / 2.4) - 0.055


def _to_oklch(rgb: Rgb) -> tuple[float, float, float]:
    r, g, b = (_to_linear(channel) for channel in rgb)
    lms_l = math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b)
    m = math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b)
    s = math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)
    lightness = 0.2104542553 * lms_l + 0.793617785 * m - 0.0040720468 * s
    a = 1.9779984951 * lms_l - 2.428592205 * m + 0.4505937099 * s
    b_ = 0.0259040371 * lms_l + 0.7827717662 * m - 0.808675766 * s
    return lightness, math.hypot(a, b_), math.atan2(b_, a)


def _from_oklch(lightness: float, chroma: float, hue: float) -> Rgb:
    a, b = chroma * math.cos(hue), chroma * math.sin(hue)
    lms_l = (lightness + 0.3963377774 * a + 0.2158037573 * b) ** 3
    m = (lightness - 0.1055613458 * a - 0.0638541728 * b) ** 3
    s = (lightness - 0.0894841775 * a - 1.291485548 * b) ** 3
    linear = (
        4.0767416621 * lms_l - 3.3077115913 * m + 0.2309699292 * s,
        -1.2684380046 * lms_l + 2.6097574011 * m - 0.3413193965 * s,
        -0.0041960863 * lms_l - 0.7034186147 * m + 1.707614701 * s,
    )
    return tuple(_from_linear(channel) for channel in linear)  # type: ignore[return-value]


def _in_gamut(lightness: float, chroma: float, hue: float) -> Rgb:
    for _ in range(24):
        rgb = _from_oklch(lightness, chroma, hue)
        if all(-0.001 <= channel <= 1.001 for channel in rgb):
            return rgb

        chroma *= 0.9
    return _from_oklch(lightness, 0, hue)


def _relight(color: Rgb, lightness: float, chroma: float) -> Rgb:
    _, own, hue = _to_oklch(color)
    if own < 0.02:
        chroma = own
    else:
        chroma = max(own, chroma)

    return _in_gamut(lightness, chroma, hue)
