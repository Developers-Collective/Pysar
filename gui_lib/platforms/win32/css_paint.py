import functools
import math
import re
from typing import TYPE_CHECKING

import numpy as np

if TYPE_CHECKING:
    from .title_bar import Box, TitleBarLayout

# Painted behind the buttons when the page's background is transparent or can't
# be read. Keep this in sync with WindowOptions.background_color.
FALLBACK_BACKGROUND = (0x12, 0x12, 0x14)


def background(layout: "TitleBarLayout", box: "Box") -> np.ndarray:
    """Paint the page's title bar background for the pixels in box.

    The frame draws the caption buttons, not the page. So the page's
    gradient is painted again here, for just the pixels under the buttons.

    Returns:
        The pixels as rows of BGRA, fully opaque.
    """
    left, top, right, bottom = box
    angle, stops = _fill(*layout.background)
    bar_x, bar_y, bar_width, bar_height = layout.background_box

    # The middle of every pixel column and row in the box, in CSS pixels.
    # They're measured from the top left corner of the element that paints
    # the background.
    xs = (np.arange(left, right) + 0.5) / layout.scale - bar_x
    ys = (np.arange(top, bottom) - layout.page_top + 0.5) / layout.scale - bar_y

    # CSS angles turn clockwise from straight up. Screen y grows downwards.
    sin = math.sin(math.radians(angle))
    cos = math.cos(math.radians(angle))

    # The length of the gradient line, or 1 for an element without a size.
    length = abs(bar_width * sin) + abs(bar_height * cos) or 1.0

    # How far along the gradient line each pixel lies, from 0 to 1.
    #
    # xs[None, :] and ys[:, None] turn the columns and rows into a grid
    # with one value per pixel.
    along = ((xs[None, :] - bar_width / 2) * sin - (ys[:, None] - bar_height / 2) * cos) / length + 0.5

    # Interpolate each color channel between the stops. Before the first stop
    # and after the last one, np.interp keeps their colors.
    positions = [position for position, _ in stops]
    reds = [color[0] for _, color in stops]
    greens = [color[1] for _, color in stops]
    blues = [color[2] for _, color in stops]

    pixels = np.empty((bottom - top, right - left, 4), dtype=np.uint8)
    pixels[..., 0] = np.rint(np.interp(along, positions, blues))
    pixels[..., 1] = np.rint(np.interp(along, positions, greens))
    pixels[..., 2] = np.rint(np.interp(along, positions, reds))
    pixels[..., 3] = 255  # fully opaque
    return pixels


# Computed colors use commas or spaces, with an optional alpha after a slash.
_COLOR = re.compile(r"rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:\s*[,/]\s*([\d.]+)(%?))?\s*\)")

# The angle in degrees of each direction that linear-gradient() takes as
# words.
_SIDES = {"to top": 0.0, "to right": 90.0, "to bottom": 180.0, "to left": 270.0}


RGB = tuple[int, int, int]

# A color and its position along the gradient, from 0 to 1.
ColorStop = tuple[float, RGB]

# A gradient's angle in degrees and its color stops.
Gradient = tuple[float, tuple[ColorStop, ...]]


@functools.lru_cache(maxsize=16)
def _fill(image: str, color: str) -> Gradient:
    gradient = _linear_gradient(image)
    if gradient is not None:
        return gradient

    solid = _color(color) or FALLBACK_BACKGROUND
    return 180.0, ((0.0, solid), (1.0, solid))  # the same color from top to bottom


def _linear_gradient(image: str) -> Gradient | None:
    start = image.find("linear-gradient(")
    if start < 0:
        return None

    # Commas inside a color function do not separate gradient stops.
    parts, depth, current = [], 0, ""
    for character in image[start + len("linear-gradient(") :]:
        if character == "(":
            depth += 1
        elif character == ")":
            if depth == 0:
                break

            depth -= 1

        if character == "," and depth == 0:
            parts.append(current.strip())
            current = ""
        else:
            current += character
    parts.append(current.strip())

    # The first argument is the direction (110deg, to right, ...) unless it's
    # already a color. Without a direction, the gradient runs to the bottom.
    angle = 180.0
    if parts and not _COLOR.search(parts[0]):
        angle = _angle(parts.pop(0))

    stops: list[tuple[float | None, RGB]] = []
    for part in parts:
        match = _COLOR.search(part)

        if match is None:
            return None

        rest = part[match.end() :].strip().split()
        position = float(rest[0][:-1]) / 100 if rest and rest[0].endswith("%") else None

        # Fully transparent stops need a background color to paint against.
        stops.append((position, _color(match.group(0)) or FALLBACK_BACKGROUND))

    # CSS needs at least two stops for a gradient.
    if len(stops) < 2:
        return None

    return angle, _place_stops(stops)


def _angle(text: str) -> float:
    text = text.strip()
    if text in _SIDES:
        return _SIDES[text]

    for unit, factor in (("deg", 1.0), ("grad", 0.9), ("rad", 180 / math.pi), ("turn", 360.0)):
        if text.endswith(unit):
            try:
                return float(text[: -len(unit)]) * factor
            except ValueError:
                break

    return 180.0


def _place_stops(stops: list[tuple[float | None, RGB]]) -> tuple[ColorStop, ...]:
    """Resolve omitted and out-of-order stop positions using CSS rules."""
    positions = [position for position, _ in stops]

    # Unspecified endpoints default to the start and end of the gradient.
    if positions[0] is None:
        positions[0] = 0.0
    if positions[-1] is None:
        positions[-1] = 1.0

    # Positions never go backwards. Moving a stop up to the furthest position
    # so far creates a hard edge between the colors.
    furthest = positions[0]
    for index, position in enumerate(positions):
        if position is not None:
            furthest = max(furthest, position)
            positions[index] = furthest

    # Spread unspecified stops evenly between their positioned neighbors.
    index = 1
    while index < len(positions):
        if positions[index] is not None:
            index += 1
            continue

        # The stops from index up to (but not including) end have no position.
        # The last stop always has one, so end is always found.
        end = index
        while positions[end] is None:
            end += 1

        before, after = positions[index - 1], positions[end]
        gaps = end - index + 1
        for step, missing in enumerate(range(index, end), start=1):
            positions[missing] = before + (after - before) * step / gaps
        index = end

    return tuple((position, color) for position, (_, color) in zip(positions, stops))


_FILTER = re.compile(r"(saturate|brightness)\(\s*([\d.]+)(%?)\s*\)")


def cover(pixels: np.ndarray, overlays: tuple) -> None:
    """Lay the page's overlays over the buttons' background, bottom first.

    Each one filters what's under it (backdrop-filter, of which only
    saturate and brightness show on a smooth gradient), paints its color,
    and shows at its opacity.
    """
    for color, opacity, filters in overlays:
        under = pixels[..., :3].astype(np.float32)
        over = under.copy()
        for name, amount, percent in _FILTER.findall(filters):
            value = float(amount) / (100 if percent else 1)
            over = _saturate(over, value) if name == "saturate" else over * value
        rgba = _rgba(color)
        if rgba is not None:
            *rgb, alpha = rgba
            over = over * (1 - alpha) + np.array(rgb[::-1], dtype=np.float32) * alpha
        mixed = under * (1 - opacity) + over * opacity
        pixels[..., :3] = np.clip(np.rint(mixed), 0, 255).astype(np.uint8)


def _saturate(bgr: np.ndarray, amount: float) -> np.ndarray:
    # CSS's saturate() matrix, applied in sRGB like Chromium does.
    s = amount
    rgb_matrix = np.array(
        [
            [0.213 + 0.787 * s, 0.715 - 0.715 * s, 0.072 - 0.072 * s],
            [0.213 - 0.213 * s, 0.715 + 0.285 * s, 0.072 - 0.072 * s],
            [0.213 - 0.213 * s, 0.715 - 0.715 * s, 0.072 + 0.928 * s],
        ],
        dtype=np.float32,
    )

    # The pixels are BGR, so reverse both the rows and the columns of the
    # RGB matrix.
    bgr_matrix = rgb_matrix[::-1, ::-1]
    return bgr @ bgr_matrix.T


def _rgba(text: str) -> tuple[float, float, float, float] | None:
    match = _COLOR.search(text or "")
    if match is None:
        return None

    alpha = 1.0
    if match.group(4) is not None:
        alpha = float(match.group(4)) / (100 if match.group(5) else 1)
    if alpha <= 0:
        return None

    red, green, blue = (min(255.0, float(value)) for value in match.group(1, 2, 3))
    return red, green, blue, min(alpha, 1.0)


def _color(text: str) -> tuple[int, ...] | None:
    match = _COLOR.search(text or "")
    if match is None:
        return None

    alpha = match.group(4)
    if alpha is not None and float(alpha) == 0:
        return None

    return tuple(min(255, round(float(value))) for value in match.group(1, 2, 3))
