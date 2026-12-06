import ctypes
import logging
from collections.abc import Callable
from ctypes import POINTER, byref, c_void_p, wintypes
from typing import TYPE_CHECKING, Any

import numpy as np

from ...windowing.media import MediaAction, NowPlaying, Pressed
from . import native as n
from .caption import FONT
from .com import GUID, HRESULT, ComObject, guid

if TYPE_CHECKING:
    from ...windowing.window import Window

logger = logging.getLogger(__name__)

SUBCLASS_ID = 0x50797462  # "Pytb" in ASCII

TASKBAR_LIST = "{56fdf344-fd6d-11d0-958a-006097c9a090}"
TASKBAR_LIST3 = "{ea1afb91-9e28-4b86-90e9-9e9f8a5eefaf}"
CLSCTX_INPROC_SERVER = 1

# Method indexes of ITaskbarList3.
HR_INIT = 3
THUMB_BAR_ADD_BUTTONS = 15
THUMB_BAR_UPDATE_BUTTONS = 16

# Values of THUMBBUTTONMASK and THUMBBUTTONFLAGS.
THB_ICON = 0x2
THB_TOOLTIP = 0x4
THB_FLAGS = 0x8
THBF_ENABLED = 0x0
THBF_DISABLED = 0x1
THBF_HIDDEN = 0x8

# WM_COMMAND's notification code for a pressed button. The button's id comes
# with it.
THBN_CLICKED = 0x1800

# Explorer broadcasts this message when it makes a window's taskbar button, and
# again after Explorer restarts. WM_SETTINGCHANGE names this setting when the
# user switches Windows between light and dark.
TASKBAR_BUTTON_CREATED = "TaskbarButtonCreated"
COLORS_CHANGED = "ImmersiveColorSet"

# The buttons by id, in the order shown.
ACTIONS = (MediaAction.PREVIOUS, MediaAction.TOGGLE, MediaAction.NEXT)

# Glyphs of the icon font. The filled ones are only sure to exist in Windows
# 11's font, so Windows 10 gets the outlined ones.
if n.WINDOWS_11:
    PREVIOUS, PLAY, PAUSE, NEXT = 0xF8AC, 0xF5B0, 0xF8AE, 0xF8AD
else:
    PREVIOUS, PLAY, PAUSE, NEXT = 0xE892, 0xE768, 0xE769, 0xE893

# How much of the icon's height a glyph takes. The rest is the margin.
GLYPH_SHARE = 0.75

# Glyph colors over a dark and a light taskbar preview.
ON_DARK = (255, 255, 255)
ON_LIGHT = (28, 28, 28)

_ole32 = ctypes.WinDLL("ole32")
_ole32.CoCreateInstance.argtypes = [POINTER(GUID), c_void_p, wintypes.DWORD, POINTER(GUID), POINTER(c_void_p)]
_ole32.CoCreateInstance.restype = HRESULT


class THUMBBUTTON(ctypes.Structure):
    """One button of a taskbar preview, for ITaskbarList3."""

    _fields_ = [
        ("dwMask", wintypes.DWORD),
        ("iId", wintypes.UINT),
        ("iBitmap", wintypes.UINT),
        ("hIcon", wintypes.HICON),
        ("szTip", wintypes.WCHAR * 260),
        ("dwFlags", wintypes.DWORD),
    ]


class ThumbBars:
    """The media buttons in the taskbar preview of the window that plays.

    Windows shows a window's preview while the pointer rests on its taskbar
    button. The buttons are Previous, Play or Pause, and Next. Any thread may
    call show() and clear(), one at a time.
    """

    def __init__(self, pressed: Pressed) -> None:
        self._pressed = pressed

        # The window and button states shown last, and that window's form.
        self._shown: tuple[int, bool, bool, bool] | None = None
        self._form: Any = None
        self._failed = False

        # The bars by window handle. Only the GUI thread reads or changes them.
        self._bars: dict[int, ThumbBar] = {}

    def show(self, now: NowPlaying, window: "Window") -> None:
        """Show the buttons for now on window's preview and nowhere else."""
        # native_window is pywebview's WinForms form.
        form = window.native_window
        shown = (int(form.Handle.ToInt64()), now.playing, now.can_previous, now.can_next)
        if shown == self._shown:
            return

        self._shown, self._form = shown, form
        self._on_gui_thread(lambda: self._show(*shown))

    def clear(self) -> None:
        """Hide the buttons."""
        if self._shown is None:
            return

        self._shown = None
        self._on_gui_thread(lambda: self._show(0, False, False, False))

    def _show(self, hwnd: int, playing: bool, can_previous: bool, can_next: bool) -> None:
        for other, bar in self._bars.items():
            if other != hwnd:
                bar.hide()

        if not hwnd:
            return

        bar = self._bars.get(hwnd)
        if bar is None:
            bar = self._bars[hwnd] = ThumbBar(hwnd, self._pressed, lambda: self._bars.pop(hwnd, None))
        bar.show(playing, can_previous, can_next)

    def _on_gui_thread(self, function: Callable[[], None]) -> None:
        from System import Action

        def run() -> None:
            if self._failed:
                return

            try:
                function()
            except Exception:
                # The buttons are a nicety. Playback goes on without them.
                logger.warning("the taskbar's media buttons failed, so they stay off", exc_info=True)
                self._failed = True

        try:
            self._form.BeginInvoke(Action(run))
        except Exception:
            # The form is gone.
            pass


class ThumbBar:
    """The media buttons of one window's taskbar preview.

    Make and call a ThumbBar on the window's GUI thread only. It lives until
    its window is destroyed and calls gone then. Windows can't take buttons off
    a preview again, so hide() only hides them.
    """

    def __init__(self, hwnd: int, pressed: Pressed, gone: Callable[[], object]) -> None:
        self.hwnd = hwnd
        self._pressed = pressed
        self._gone = gone

        # The button states to show, None while the buttons are hidden.
        self._state: tuple[bool, bool, bool] | None = None
        self._added = False
        self._icons: dict[int, int] = {}
        self._created_message = n.RegisterWindowMessageW(TASKBAR_BUTTON_CREATED)

        out = c_void_p()
        _ole32.CoCreateInstance(
            byref(guid(TASKBAR_LIST)), None, CLSCTX_INPROC_SERVER, byref(guid(TASKBAR_LIST3)), byref(out)
        )
        self._taskbar = ComObject(out)
        self._taskbar.call(HR_INIT)

        # Keep a reference, or ctypes frees the callback while Windows still
        # calls it.
        self._procedure = n.SUBCLASSPROC(self._window_procedure)
        if not n.SetWindowSubclass(hwnd, self._procedure, SUBCLASS_ID, 0):
            self._taskbar.release()
            raise ctypes.WinError(ctypes.get_last_error())

    def show(self, playing: bool, can_previous: bool, can_next: bool) -> None:
        self._state = (playing, can_previous, can_next)
        self._apply()

    def hide(self) -> None:
        self._state = None
        self._apply()

    def _apply(self) -> None:
        """Send the buttons to the taskbar as _state says."""
        if self._state is None and not self._added:
            return

        playing, can_previous, can_next = self._state or (False, False, False)
        shown = (
            (PREVIOUS, "Previous", can_previous),
            (PAUSE if playing else PLAY, "Pause" if playing else "Play", True),
            (NEXT, "Next", can_next),
        )

        buttons = (THUMBBUTTON * len(shown))()
        for index, (glyph, tip, enabled) in enumerate(shown):
            button = buttons[index]
            button.dwMask = THB_ICON | THB_TOOLTIP | THB_FLAGS
            button.iId = index
            button.hIcon = self._icon(glyph)
            button.szTip = tip
            if self._state is None:
                button.dwFlags = THBF_HIDDEN
            else:
                button.dwFlags = THBF_ENABLED if enabled else THBF_DISABLED

        method = THUMB_BAR_UPDATE_BUTTONS if self._added else THUMB_BAR_ADD_BUTTONS
        self._taskbar.call(
            method, (wintypes.HWND, self.hwnd), (wintypes.UINT, len(buttons)), (POINTER(THUMBBUTTON), buttons)
        )
        self._added = True

    def _icon(self, glyph: int) -> int:
        icon = self._icons.get(glyph)
        if icon is None:
            dpi = n.GetDpiForWindow(self.hwnd) or 96  # 96 DPI is 100% scale
            size = n.GetSystemMetricsForDpi(n.SM_CXSMICON, dpi)
            color = ON_DARK if n.taskbar_uses_dark_mode() else ON_LIGHT
            icon = self._icons[glyph] = _glyph_icon(glyph, size, color)
        return icon

    def _drop_icons(self) -> None:
        # The taskbar keeps copies of the icons it was given.
        for icon in self._icons.values():
            n.DestroyIcon(icon)
        self._icons.clear()

    def _window_procedure(self, hwnd, message, wparam, lparam, subclass, data):
        try:
            result = self._handle(message, wparam, lparam)
            if result is not None:
                return result
        except Exception:
            logger.exception("the taskbar's media buttons failed")
        return n.DefSubclassProc(hwnd, message, wparam, lparam)

    def _handle(self, message: int, wparam: int, lparam: int) -> int | None:
        if message == n.WM_COMMAND and (wparam >> 16) & 0xFFFF == THBN_CLICKED:
            button = wparam & 0xFFFF
            if button < len(ACTIONS):
                self._pressed(ACTIONS[button], None)
            return 0

        if message == self._created_message:
            # The new taskbar button has no buttons in its preview yet.
            self._added = False
            self._apply()

        elif message == n.WM_SETTINGCHANGE and lparam and ctypes.wstring_at(lparam) == COLORS_CHANGED:
            self._drop_icons()
            self._apply()

        elif message == n.WM_NCDESTROY:
            n.RemoveWindowSubclass(self.hwnd, self._procedure, SUBCLASS_ID)
            self._drop_icons()
            self._taskbar.release()
            self._gone()

        return None


def _glyph_icon(glyph: int, size: int, color: tuple[int, int, int]) -> int:
    """Return an icon of size by size pixels with the icon font's glyph.

    The glyph is drawn in color, as (red, green, blue), on a transparent
    background. The caller owns the icon and frees it with DestroyIcon().
    """
    info = n.BITMAPINFO()
    info.bmiHeader.biSize = ctypes.sizeof(n.BITMAPINFOHEADER)
    info.bmiHeader.biWidth = size
    info.bmiHeader.biHeight = -size  # negative height means the rows go from top to bottom
    info.bmiHeader.biPlanes = 1
    info.bmiHeader.biBitCount = 32  # 32 bits per pixel

    memory = n.CreateCompatibleDC(None)
    bits = c_void_p()
    bitmap = n.CreateDIBSection(memory, byref(info), n.DIB_RGB_COLORS, byref(bits), None, 0)
    if not bitmap or not bits:
        n.DeleteDC(memory)
        raise ctypes.WinError(ctypes.get_last_error())

    ctypes.memset(bits, 0, size * size * 4)

    # Grayscale smoothing. ClearType would color the glyph's edges.
    height = -round(size * GLYPH_SHARE)  # negative means the em size, like CSS's font-size
    font = n.CreateFontW(height, 0, 0, 0, n.FW_NORMAL, 0, 0, 0, n.DEFAULT_CHARSET, 0, 0, n.ANTIALIASED_QUALITY, 0, FONT)
    old_bitmap = n.SelectObject(memory, bitmap)
    old_font = n.SelectObject(memory, font)

    # White on black makes every pixel's value how much the glyph covers it.
    n.SetBkMode(memory, n.TRANSPARENT)
    n.SetTextColor(memory, n.colorref(255, 255, 255))
    area = wintypes.RECT(0, 0, size, size)
    n.DrawTextW(memory, chr(glyph), 1, byref(area), n.DT_CENTER | n.DT_VCENTER | n.DT_SINGLELINE | n.DT_NOCLIP)
    n.SelectObject(memory, old_font)
    n.SelectObject(memory, old_bitmap)

    # An icon's pixels are blue, green, red and alpha. Windows wants the color
    # as it is, not multiplied by the alpha.
    pixels = np.ctypeslib.as_array((ctypes.c_ubyte * (size * size * 4)).from_address(bits.value))
    pixels = pixels.reshape(size, size, 4)
    pixels[..., 3] = pixels[..., 0]
    pixels[..., :3] = color[::-1]

    # Windows asks for a mask but ignores it when the color bitmap has alpha.
    mask = n.CreateBitmap(size, size, 1, 1, None)
    icon = n.CreateIconIndirect(byref(n.ICONINFO(True, 0, 0, mask, bitmap)))

    for each in (mask, bitmap, font):
        n.DeleteObject(each)
    n.DeleteDC(memory)

    if not icon:
        raise ctypes.WinError(ctypes.get_last_error())

    return icon
