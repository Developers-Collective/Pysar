import ctypes
from ctypes import wintypes
from typing import TYPE_CHECKING

import numpy as np

from . import native as n
from .css_paint import background, cover

if TYPE_CHECKING:
    from .backend import Win32WindowBackend
    from .title_bar import TitleBarLayout

BUTTONS = {n.HTMINBUTTON: "minimize", n.HTMAXBUTTON: "maximize", n.HTCLOSE: "close"}

GLYPHS = {
    n.HTMINBUTTON: 0xE921,  # ChromeMinimize
    n.HTMAXBUTTON: 0xE922,  # ChromeMaximize
    n.HTCLOSE: 0xE8BB,  # ChromeClose
}

RESTORE = 0xE923  # ChromeRestore

FONT = "Segoe Fluent Icons" if n.WINDOWS_11 else "Segoe MDL2 Assets"
GLYPH_SIZE = 10

# Inactive windows dim icons by blending the background with 45% of the
# highlight color.
INACTIVE_GLYPH = 0.45

# The icon color and the highlight color laid over a hovered or pressed button.
DARK_MODE_GLYPH = (233, 231, 241)
DARK_MODE_HIGHLIGHT = (255, 255, 255)
LIGHT_MODE_GLYPH = (28, 28, 28)
LIGHT_MODE_HIGHLIGHT = (0, 0, 0)

# Opacity of the highlight laid over a hovered or pressed caption button.
HOVER_HIGHLIGHT = 0.06
PRESSED_HIGHLIGHT = 0.04

# The close button turns red while it's hovered, and lets a little of the
# background show through while it's pressed.
CLOSE_RED = (196, 43, 28)
CLOSE_PRESSED_OPACITY = 0.9


class CaptionButtons:
    """The window's caption buttons: minimize, maximize and close."""

    def __init__(self, hwnd: int, backend: "Win32WindowBackend") -> None:
        self.hwnd = hwnd
        self._backend = backend
        self._layout: TitleBarLayout | None = None
        self._hover: int | None = None
        self._pressed: int | None = None
        self._active = True
        self._dark = True
        self._tracking = False
        self._fonts: dict[int, int] = {}

    def place(self, layout: "TitleBarLayout | None") -> None:
        self._layout = layout
        self.redraw()

    def hit_test(self, x: int, y: int) -> int | None:
        if self._layout is not None:
            for code, (left, top, right, bottom) in self._layout.buttons:
                if left <= x < right and top <= y < bottom:
                    return code

        return None

    def handle(self, message: int, wparam: int) -> int | None:
        """Handle a non-client mouse message over the caption buttons.

        wparam is the hit test code of the button under the pointer.

        Returns:
            The message's result, or None to let Windows handle the message.
        """
        code = wparam if wparam in BUTTONS else None
        if message == n.WM_NCMOUSEMOVE:
            self._track_leave()
            self._show(code, self._pressed if self._pressed == code else None)

            # Windows' own handling opens Snap Layouts over HTMAXBUTTON.
            return None

        if message == n.WM_NCMOUSELEAVE:
            self._tracking = False
            self._show(None, None)
            return None

        if code is None:
            return None

        if message in (n.WM_NCLBUTTONDOWN, n.WM_NCLBUTTONDBLCLK):
            self._show(code, code)
            return 0

        if message == n.WM_NCLBUTTONUP:
            if code == self._pressed:
                self._backend.caption_clicked(BUTTONS[code])

            self._show(code, None)
            return 0

        # Suppress the window menu and classic button tracking on the buttons.
        return 0

    def set_active(self, active: bool) -> None:
        if active != self._active:
            self._active = active
            self.redraw()

    def set_dark(self, dark: bool) -> None:
        if dark != self._dark:
            self._dark = dark
            self.redraw()

    def redraw(self) -> None:
        hdc = n.GetDC(self.hwnd)
        if not hdc:
            return

        try:
            self.paint(hdc)
        finally:
            n.ReleaseDC(self.hwnd, hdc)

    def paint(self, hdc: int) -> None:
        """Draw the caption buttons into the frame's device context."""
        WHITE = (255, 255, 255)

        if self._dark:
            normal_glyph, highlight = DARK_MODE_GLYPH, DARK_MODE_HIGHLIGHT
        else:
            normal_glyph, highlight = LIGHT_MODE_GLYPH, LIGHT_MODE_HIGHLIGHT

        layout = self._layout
        caption = layout.caption if layout is not None else None

        if caption is None:
            return

        left, top, right, bottom = caption

        if right <= left or bottom <= top:
            return

        pixels = background(layout, caption)

        # Like a sheet's scrim. The page can't draw over the buttons.
        cover(pixels, layout.overlays)
        glyphs = []

        for code, (button_left, button_top, button_right, button_bottom) in layout.buttons:
            area = pixels[button_top - top : button_bottom - top, button_left - left : button_right - left]
            hovered = code == self._hover
            pressed = code == self._pressed

            if code == n.HTCLOSE and (hovered or pressed):
                _blend(area, CLOSE_RED, CLOSE_PRESSED_OPACITY if pressed else 1.0)
                glyph_color = WHITE
            elif pressed:
                _blend(area, highlight, PRESSED_HIGHLIGHT)
                glyph_color = normal_glyph
            elif hovered:
                _blend(area, highlight, HOVER_HIGHLIGHT)
                glyph_color = normal_glyph
            elif self._active:
                glyph_color = normal_glyph
            else:
                glyph_color = _mix(area, highlight, INACTIVE_GLYPH)

            if code == n.HTMAXBUTTON and layout.maximized:
                glyph = RESTORE
            else:
                glyph = GLYPHS[code]

            # GDI draws icons relative to the bitmap's top left corner.
            rect = wintypes.RECT(button_left - left, button_top - top, button_right - left, button_bottom - top)
            glyphs.append((glyph, glyph_color, rect))

        self._blit(hdc, pixels, left, top, glyphs)

    def _blit(self, hdc: int, pixels: np.ndarray, left: int, top: int, glyphs: list) -> None:
        """Copy the buttons' pixels and icons onto the frame at (left, top)."""
        # GDI can't draw onto a numpy array, so the pixels are copied into
        # a GDI bitmap. The icons are drawn onto that bitmap, and then the
        # finished bitmap is copied onto the frame in a single step, so the
        # buttons never show half drawn.
        #
        # glyphs holds a (code point, color, rect) for each icon. Each rect is
        # measured from the bitmap's top left corner.

        height, width = pixels.shape[:2]

        info = n.BITMAPINFO()
        info.bmiHeader.biSize = ctypes.sizeof(n.BITMAPINFOHEADER)
        info.bmiHeader.biWidth = width
        info.bmiHeader.biHeight = -height  # negative height means the rows go from top to bottom
        info.bmiHeader.biPlanes = 1
        info.bmiHeader.biBitCount = 32  # 32 bits per pixel

        # GDI only draws through a device context, so the bitmap gets one of its
        # own. CreateDIBSection also gives us a pointer to the bitmap's pixels.
        memory = n.CreateCompatibleDC(hdc)
        if not memory:
            return

        bits = ctypes.c_void_p()
        bitmap = n.CreateDIBSection(memory, ctypes.byref(info), n.DIB_RGB_COLORS, ctypes.byref(bits), None, 0)
        if not bitmap or not bits:
            # GDI is out of resources. Skip this paint and try again at the
            # next one.
            if bitmap:
                n.DeleteObject(bitmap)

            n.DeleteDC(memory)
            return

        ctypes.memmove(bits, pixels.ctypes.data, pixels.nbytes)

        # SelectObject returns the previous object. Restore it before deleting
        # the bitmap so GDI no longer holds a reference to the bitmap.
        old_bitmap = n.SelectObject(memory, bitmap)
        old_font = n.SelectObject(memory, self._font())

        n.SetBkMode(memory, n.TRANSPARENT)
        for glyph, color, rect in glyphs:
            n.SetTextColor(memory, n.colorref(*color))

            # Icons fit inside their buttons, so GDI need not clip the text.
            n.DrawTextW(
                memory, chr(glyph), 1, ctypes.byref(rect), n.DT_CENTER | n.DT_VCENTER | n.DT_SINGLELINE | n.DT_NOCLIP
            )

        n.BitBlt(hdc, left, top, width, height, memory, 0, 0, n.SRCCOPY)

        # Keep the font cached for the next repaint.
        n.SelectObject(memory, old_font)
        n.SelectObject(memory, old_bitmap)
        n.DeleteObject(bitmap)
        n.DeleteDC(memory)

    def _font(self) -> int:
        """Return the icon font at the window's current DPI."""
        dpi = n.GetDpiForWindow(self.hwnd) or 96  # 96 DPI is 100% scale; 0 means the handle isn't valid
        font = self._fonts.get(dpi)
        if font is not None:
            return font

        font = n.CreateFontW(
            -round(GLYPH_SIZE * dpi / 96),  # height (negative means the em size, like CSS's font-size)
            0,  # width (0 picks the one that matches the height)
            0,  # escapement (the text's angle)
            0,  # orientation (each character's angle)
            n.FW_NORMAL,  # weight
            0,  # italic
            0,  # underline
            0,  # strikeout
            n.DEFAULT_CHARSET,  # character set
            0,  # output precision (default)
            0,  # clipping precision (default)
            n.CLEARTYPE_QUALITY,  # smoothing (ClearType)
            0,  # pitch and family (default)
            FONT,  # the font's name
        )
        self._fonts[dpi] = font
        return font

    def _track_leave(self) -> None:
        """Ask Windows to report when the mouse leaves the non-client area."""
        if self._tracking:
            return

        event = n.TRACKMOUSEEVENT(
            ctypes.sizeof(n.TRACKMOUSEEVENT),
            n.TME_LEAVE | n.TME_NONCLIENT,  # what to report (leaving the non-client area)
            self.hwnd,  # the window to watch
            0,  # hover time (only for hover messages, and we don't ask for those)
        )
        self._tracking = bool(n.TrackMouseEvent(ctypes.byref(event)))

    def _show(self, hover: int | None, pressed: int | None) -> None:
        """Redraw buttons selected by hit test code, or None for no button."""
        if (hover, pressed) == (self._hover, self._pressed):
            return

        self._hover = hover
        self._pressed = pressed
        self.redraw()

        # The page mirrors hover and pressed states on its caption elements.
        # It identifies buttons by name rather than Windows hit test code.
        self._backend.caption_changed(BUTTONS.get(hover), BUTTONS.get(pressed))


def _blend(area: np.ndarray, color: tuple[int, int, int], alpha: float) -> None:
    """Lay a color over every pixel of an area."""
    color_bgr = np.array(color[::-1], dtype=np.float32)
    blended = area[..., :3] * (1 - alpha) + color_bgr * alpha
    area[..., :3] = np.rint(blended).astype(np.uint8)


def _mix(area: np.ndarray, color: tuple[int, int, int], alpha: float) -> tuple[int, int, int]:
    """Mix an area's average color with another color.

    Returns:
        The mixed color as (red, green, blue).
    """
    blue, green, red = area[..., :3].reshape(-1, 3).mean(axis=0)
    average = (red, green, blue)
    return tuple(round(base * (1 - alpha) + value * alpha) for base, value in zip(average, color))
