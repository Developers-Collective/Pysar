from dataclasses import dataclass
from typing import Any

# (x, y, width, height) in CSS pixels, as getBoundingClientRect measures them.
Rect = tuple[float, float, float, float]

CAPTION_BUTTONS = ("minimize", "maximize", "close")

# Caps on what a page can send. Each control is cut out of a native window
# region and the background CSS is parsed whenever caption buttons repaint.
# A broken page must not make the GUI thread do unbounded work.
MAX_CONTROLS = 64
MAX_CSS = 4096
MAX_OVERLAYS = 8

# What the page lays over the caption buttons, like a sheet's scrim: its
# computed background-color, opacity and backdrop-filter.
Overlay = tuple[str, float, str]


@dataclass(frozen=True)
class TitleBarRegions:
    """Measured boxes and CSS backgrounds of a page's custom title bar."""

    bar: Rect

    # Interactive controls inside the bar (buttons, inputs, links,
    # [data-no-drag], ...) other than the caption buttons.
    controls: tuple[Rect, ...]

    # The [data-caption] buttons by name ("minimize", "maximize", "close").
    caption: dict[str, Rect]

    # Physical pixels per CSS pixel (devicePixelRatio of the page).
    scale: float

    # Computed background-image and background-color behind the caption
    # buttons. Windows paints native buttons over this background.
    background: tuple[str, str] = ("none", "")

    # The box of the element that paints that background.
    background_box: Rect | None = None

    # The [data-window-controls] row where native controls sit (macOS traffic
    # lights).
    window_controls: Rect | None = None

    # Scrims over the caption buttons, bottom first. Backends that paint the
    # buttons natively blend these over the background.
    overlays: tuple[Overlay, ...] = ()

    def is_drag(self, x: float, y: float) -> bool:
        """Return whether (x, y) in CSS pixels hits draggable bar space."""
        if not _inside(self.bar, x, y):
            return False

        if any(_inside(control, x, y) for control in self.controls):
            return False

        return not any(_inside(button, x, y) for button in self.caption.values())

    @classmethod
    def from_page(cls, data: Any) -> "TitleBarRegions | None":
        """Validate regions sent by the page, or raise ValueError."""
        if data is None:
            return None

        if not isinstance(data, dict):
            raise ValueError("Title bar regions are an object.")

        # A bar without controls or caption buttons may omit them or send null.
        controls = data.get("controls") or []
        caption = data.get("caption") or {}
        if not isinstance(controls, list) or len(controls) > MAX_CONTROLS or not isinstance(caption, dict):
            raise ValueError("Title bar regions have a list of controls and an object of caption buttons.")

        # bool is an int in Python, so True would pass as a scale of 1.
        scale = data.get("scale")
        if isinstance(scale, bool) or not isinstance(scale, (int, float)) or not 0.25 <= scale <= 8:
            raise ValueError("Title bar regions need the page's scale.")

        # Without a background, the buttons are painted over the window's own
        # color. Non-dict values leave image and color at None and fail below.
        background = data.get("background") or {}
        image = background.get("image", "none") if isinstance(background, dict) else None
        color = background.get("color", "") if isinstance(background, dict) else None

        if not isinstance(image, str) or not isinstance(color, str) or len(image) + len(color) > MAX_CSS:
            raise ValueError("A title bar's background is its computed CSS.")

        # background is known to be a dict once image and color are strings.
        box = background.get("rect")

        return cls(
            bar=_rect(data.get("bar")),
            controls=tuple(_rect(control) for control in controls),
            # Ignore unknown button names so one unexpected attribute doesn't
            # break the whole title bar.
            caption={name: _rect(rect) for name, rect in caption.items() if name in CAPTION_BUTTONS},
            scale=float(scale),
            background=(image, color),
            background_box=_rect(box) if box is not None else None,
            window_controls=_rect(row) if (row := data.get("windowControls")) is not None else None,
            overlays=_overlays(data.get("overlays") or []),
        )


def _overlays(value: Any) -> tuple[Overlay, ...]:
    if not isinstance(value, list) or len(value) > MAX_OVERLAYS:
        raise ValueError("Title bar overlays are a short list.")

    overlays = []
    for overlay in value:
        color = overlay.get("color") if isinstance(overlay, dict) else None
        opacity = overlay.get("opacity") if isinstance(overlay, dict) else None
        filters = overlay.get("filter") if isinstance(overlay, dict) else None
        if (
            not isinstance(color, str)
            or not isinstance(filters, str)
            or len(color) + len(filters) > MAX_CSS
            or isinstance(opacity, bool)
            or not isinstance(opacity, (int, float))
        ):
            raise ValueError("A title bar overlay is its computed color, opacity and backdrop filter.")

        overlays.append((color, min(max(float(opacity), 0.0), 1.0), filters))

    return tuple(overlays)


def _rect(value: Any) -> Rect:
    if (
        not isinstance(value, list)
        or len(value) != 4
        or not all(isinstance(v, (int, float)) and not isinstance(v, bool) for v in value)
    ):
        raise ValueError("A rectangle is [x, y, width, height].")

    # getBoundingClientRect never returns negative sizes, so only a broken page
    # sends them. Clamp to zero for an empty region instead of an inverted one.
    x, y, width, height = (float(v) for v in value)
    return x, y, max(width, 0.0), max(height, 0.0)


def _inside(rect: Rect, x: float, y: float) -> bool:
    left, top, width, height = rect
    return left <= x < left + width and top <= y < top + height
