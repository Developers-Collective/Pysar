import ctypes
import functools
import sys
from ctypes import wintypes
from types import SimpleNamespace
from typing import TYPE_CHECKING, Any

if TYPE_CHECKING:
    from ...windowing.dialogs import MessageBox

# Constants from winuser.h.
MB_OK = 0x0
MB_OKCANCEL = 0x1
MB_ABORTRETRYIGNORE = 0x2
MB_YESNOCANCEL = 0x3
MB_YESNO = 0x4
MB_ICONQUESTION = 0x20
MB_ICONWARNING = 0x30
MB_DEFBUTTON = (0x000, 0x100, 0x200)
IDOK, IDCANCEL, IDABORT, IDRETRY, IDIGNORE, IDYES, IDNO = 1, 2, 3, 4, 5, 6, 7
WH_CBT = 5
HCBT_ACTIVATE = 5
GW_HWNDNEXT = 2
GW_CHILD = 5
WM_PAINT = 0x000F
WM_GETFONT = 0x0031
SWP_NOZORDER = 0x0004
SWP_NOACTIVATE = 0x0010
WM_ERASEBKGND = 0x0014
WM_NCDESTROY = 0x0082
WM_CTLCOLORBTN = 0x0135
WM_CTLCOLORDLG = 0x0136
WM_CTLCOLORSTATIC = 0x0138
WM_PRINTCLIENT = 0x0318

# Windows 11's dark dialog as COLORREFs: the body, the darker button band
# below the body and the text.
DARK_BODY = 0x2B2B2B
DARK_FOOTER = 0x202020
DARK_TEXT = 0xFFFFFF

# Horizontal text padding at 96 DPI, matching a stock "Cancel" button.
BUTTON_PADDING = 32

KINDS = {
    (1, False): (MB_OK, (IDOK,)),
    (2, True): (MB_OKCANCEL, (IDOK, IDCANCEL)),
    (2, False): (MB_YESNO, (IDYES, IDNO)),
    (3, True): (MB_YESNOCANCEL, (IDYES, IDNO, IDCANCEL)),
    (3, False): (MB_ABORTRETRYIGNORE, (IDABORT, IDRETRY, IDIGNORE)),
}


def layout(box: "MessageBox") -> tuple[int, tuple[int, ...], list[int]]:
    """Pick the stock MessageBox buttons that stand in for the box's buttons.

    A cancel button goes last, where Escape picks it.

    Returns:
        The MessageBox style, the stock button IDs from left to right and
        the index in box.buttons that each stock button stands for.
    """
    cancels = box.cancel is not None and len(box.buttons) > 1
    order = [index for index in range(len(box.buttons)) if not (cancels and index == box.cancel)]
    if cancels:
        order.append(box.cancel)
    style, ids = KINDS[(len(order), cancels)]
    style |= MB_DEFBUTTON[order.index(box.default)]
    style |= MB_ICONWARNING if box.warning else MB_ICONQUESTION
    return style, ids, order


def show(owner: int, title: str, box: "MessageBox", *, dark: bool = False) -> int:
    """Show the box over the owner window and wait for the answer.

    Pass 0 as owner when there is no window. Call this on the GUI thread.

    Returns:
        The index of the picked button in box.buttons, or box.dismissed
        when MessageBox failed.
    """
    api = _api()
    style, ids, order = layout(box)
    hook: Any = None
    themed = False
    sized = False
    brushes = (api.CreateSolidBrush(DARK_BODY), api.CreateSolidBrush(DARK_FOOTER)) if dark else ()

    def activated(code: int, wparam: int, lparam: int) -> int:
        nonlocal themed, sized
        if code == HCBT_ACTIVATE:
            for button, index in zip(ids, order):
                api.SetDlgItemTextW(wparam, button, box.buttons[index])
            if not sized and class_name(api, wparam) == "#32770":
                sized = True
                widen_buttons(
                    api,
                    wparam,
                    [api.GetDlgItem(wparam, button) for button in ids],
                    [box.buttons[index] for index in order],
                )
            if dark and not themed and class_name(api, wparam) == "#32770":
                themed = True
                darken(api, wparam, subclass)
        return api.CallNextHookEx(hook, code, wparam, lparam)

    def subclassed(hwnd: int, message: int, wparam: int, lparam: int, _id: int, _data: int) -> int:
        if message in (WM_CTLCOLORDLG, WM_CTLCOLORSTATIC, WM_CTLCOLORBTN):
            # The buttons sit on the band. The icon and text sit on the body.
            footer = message == WM_CTLCOLORBTN
            api.SetTextColor(wparam, DARK_TEXT)
            api.SetBkColor(wparam, DARK_FOOTER if footer else DARK_BODY)
            return brushes[footer] or 0

        if message in (WM_ERASEBKGND, WM_PRINTCLIENT):
            paint(api, hwnd, wparam, brushes)
            return 1

        if message == WM_PAINT:
            # MessageBox paints its light button band here. Paint the dark
            # band in its place.
            paint_struct = api.PAINTSTRUCT()
            paint(api, hwnd, api.BeginPaint(hwnd, ctypes.byref(paint_struct)), brushes)
            api.EndPaint(hwnd, ctypes.byref(paint_struct))
            return 0

        if message == WM_NCDESTROY:
            api.RemoveWindowSubclass(hwnd, subclass, 1)
        return api.DefSubclassProc(hwnd, message, wparam, lparam)

    callback = api.HOOKPROC(activated)
    subclass = api.SUBCLASSPROC(subclassed)
    hook = api.SetWindowsHookExW(WH_CBT, callback, None, api.GetCurrentThreadId())
    try:
        text = f"{box.message}\n\n{box.detail}" if box.detail else box.message
        answer = api.MessageBoxW(owner or None, text, title, style)
    finally:
        if hook:
            api.UnhookWindowsHookEx(hook)
        for brush in brushes:
            api.DeleteObject(brush)

    # answer is 0 when MessageBox failed.
    return order[ids.index(answer)] if answer in ids else box.dismissed


def fit_buttons(
    rects: list[tuple[int, int, int, int]], text_widths: list[int], padding: int, client_width: int
) -> tuple[list[tuple[int, int, int, int]], int]:
    """Widen buttons equally to fit their labels.

    Preserve the gaps and right margin of the stock MessageBox layout.

    Args:
        rects: Button rectangles in client pixels, ordered left to right.
        text_widths: Each label's width in pixels, in the same order.

    Returns:
        The new rects, and how much wider the dialog must get for them. Both
        unchanged when every label fits.
    """
    if all(text + padding <= right - left for (left, _, right, _), text in zip(rects, text_widths, strict=True)):
        return rects, 0

    width = max(max(right - left for left, _, right, _ in rects), max(text_widths) + padding)
    gap = rects[1][0] - rects[0][2] if len(rects) > 1 else 0
    margin = client_width - rects[-1][2]
    needed = len(rects) * width + (len(rects) - 1) * gap + 2 * margin
    extra = max(0, needed - client_width)
    fitted = []
    right = client_width + extra - margin
    for _, top, _, bottom in reversed(rects):
        fitted.append((right - width, top, right, bottom))
        right -= width + gap
    return fitted[::-1], extra


def widen_buttons(api: Any, dialog: int, handles: list[int], labels: list[str]) -> None:
    """Widen the buttons so the app's labels fit, and the dialog when needed."""
    pairs = [(handle, label) for handle, label in zip(handles, labels) if handle]
    pairs.sort(key=lambda pair: _rect(api, dialog, pair[0])[0])
    if not pairs:
        return

    rects = [_rect(api, dialog, handle) for handle, _ in pairs]
    widths = [_text_width(api, handle, label) for handle, label in pairs]
    client = wintypes.RECT()
    api.GetClientRect(dialog, ctypes.byref(client))
    scale = (api.GetDpiForWindow(dialog) or 96) / 96
    fitted, extra = fit_buttons(rects, widths, round(BUTTON_PADDING * scale), client.right)
    if fitted == rects:
        return

    if extra:
        # Widen the dialog on both sides, so it stays centred on its window.
        outer = wintypes.RECT()
        api.GetWindowRect(dialog, ctypes.byref(outer))
        api.SetWindowPos(
            dialog,
            None,
            outer.left - extra // 2,
            outer.top,
            outer.right - outer.left + extra,
            outer.bottom - outer.top,
            SWP_NOZORDER | SWP_NOACTIVATE,
        )
    for (handle, _), (left, top, right, bottom) in zip(pairs, fitted):
        api.MoveWindow(handle, left, top, right - left, bottom - top, True)


def _rect(api: Any, dialog: int, handle: int) -> tuple[int, int, int, int]:
    rect = wintypes.RECT()
    api.GetWindowRect(handle, ctypes.byref(rect))
    api.MapWindowPoints(None, dialog, ctypes.byref(rect), 2)
    return rect.left, rect.top, rect.right, rect.bottom


def _text_width(api: Any, handle: int, text: str) -> int:
    """Measure a label in its button's own font."""
    hdc = api.GetDC(handle)
    previous = api.SelectObject(hdc, api.SendMessageW(handle, WM_GETFONT, 0, 0))
    size = wintypes.SIZE()
    api.GetTextExtentPoint32W(hdc, text.replace("&", ""), len(text.replace("&", "")), ctypes.byref(size))
    api.SelectObject(hdc, previous)
    api.ReleaseDC(handle, hdc)
    return size.cx


def darken(api: Any, hwnd: int, subclass: Any) -> None:
    enabled = ctypes.c_int(1)
    api.DwmSetWindowAttribute(hwnd, api.DWMWA_USE_IMMERSIVE_DARK_MODE, ctypes.byref(enabled), ctypes.sizeof(enabled))
    for button in buttons(api, hwnd):
        api.SetWindowTheme(button, "DarkMode_Explorer", None)
    api.SetWindowSubclass(hwnd, subclass, 1, 0)


def class_name(api: Any, hwnd: int) -> str:
    name = ctypes.create_unicode_buffer(16)
    api.GetClassNameW(hwnd, name, len(name))
    return name.value


def buttons(api: Any, hwnd: int) -> list[int]:
    found = []
    child = api.GetWindow(hwnd, GW_CHILD)
    while child:
        if class_name(api, child) == "Button":
            found.append(child)
        child = api.GetWindow(child, GW_HWNDNEXT)
    return found


def paint(api: Any, hwnd: int, hdc: int, brushes: tuple[int, ...]) -> None:
    """Paint the dark dialog's body and its button band with the two brushes."""
    client = wintypes.RECT()
    api.GetClientRect(hwnd, ctypes.byref(client))
    band = client.bottom
    for button in buttons(api, hwnd):
        rect = wintypes.RECT()
        api.GetWindowRect(button, ctypes.byref(rect))
        api.MapWindowPoints(None, hwnd, ctypes.byref(rect), 2)

        # The band holds the buttons in its middle.
        band = min(band, rect.top - (client.bottom - rect.bottom))
    body = wintypes.RECT(client.left, client.top, client.right, band)
    footer = wintypes.RECT(client.left, band, client.right, client.bottom)
    api.FillRect(hdc, ctypes.byref(body), brushes[0])
    api.FillRect(hdc, ctypes.byref(footer), brushes[1])


class _PaintStruct(ctypes.Structure):
    _fields_ = [
        ("hdc", wintypes.HDC),
        ("fErase", wintypes.BOOL),
        ("rcPaint", wintypes.RECT),
        ("fRestore", wintypes.BOOL),
        ("fIncUpdate", wintypes.BOOL),
        ("rgbReserved", ctypes.c_byte * 32),
    ]


@functools.cache
def _api() -> Any:
    """Load the Win32 functions and types that the message box needs, once."""
    user32 = ctypes.WinDLL("user32", use_last_error=True)
    hook_proc = ctypes.WINFUNCTYPE(wintypes.LPARAM, ctypes.c_int, wintypes.WPARAM, wintypes.LPARAM)
    subclass_proc = ctypes.WINFUNCTYPE(
        wintypes.LPARAM,
        wintypes.HWND,
        wintypes.UINT,
        wintypes.WPARAM,
        wintypes.LPARAM,
        ctypes.c_size_t,
        ctypes.c_size_t,
    )
    build = sys.getwindowsversion().build

    return SimpleNamespace(
        HOOKPROC=hook_proc,
        SUBCLASSPROC=subclass_proc,
        PAINTSTRUCT=_PaintStruct,
        DWMWA_USE_IMMERSIVE_DARK_MODE=20 if build >= 18985 else 19,
        **_hook_functions(user32, hook_proc),
        **_window_functions(user32),
        **_paint_functions(user32),
        **_theme_functions(subclass_proc),
    )


def _bind(library: Any, name: str, restype: Any, *argtypes: Any) -> Any:
    bound = getattr(library, name)
    bound.restype = restype
    bound.argtypes = argtypes
    return bound


def _hook_functions(user32: Any, hook_proc: Any) -> dict[str, Any]:
    """Return the functions that show the message box and hook its creation."""
    kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
    return {
        "SetWindowsHookExW": _bind(
            user32, "SetWindowsHookExW", wintypes.HHOOK, ctypes.c_int, hook_proc, wintypes.HINSTANCE, wintypes.DWORD
        ),
        "CallNextHookEx": _bind(
            user32, "CallNextHookEx", wintypes.LPARAM, wintypes.HHOOK, ctypes.c_int, wintypes.WPARAM, wintypes.LPARAM
        ),
        "UnhookWindowsHookEx": _bind(user32, "UnhookWindowsHookEx", wintypes.BOOL, wintypes.HHOOK),
        "MessageBoxW": _bind(
            user32, "MessageBoxW", ctypes.c_int, wintypes.HWND, wintypes.LPCWSTR, wintypes.LPCWSTR, wintypes.UINT
        ),
        "GetCurrentThreadId": _bind(kernel32, "GetCurrentThreadId", wintypes.DWORD),
    }


def _window_functions(user32: Any) -> dict[str, Any]:
    """Return the functions that find, measure and move the dialog's windows."""
    rect = ctypes.POINTER(wintypes.RECT)
    return {
        "SetDlgItemTextW": _bind(
            user32, "SetDlgItemTextW", wintypes.BOOL, wintypes.HWND, ctypes.c_int, wintypes.LPCWSTR
        ),
        "GetDlgItem": _bind(user32, "GetDlgItem", wintypes.HWND, wintypes.HWND, ctypes.c_int),
        "SendMessageW": _bind(
            user32, "SendMessageW", wintypes.LPARAM, wintypes.HWND, wintypes.UINT, wintypes.WPARAM, wintypes.LPARAM
        ),
        "MoveWindow": _bind(
            user32,
            "MoveWindow",
            wintypes.BOOL,
            wintypes.HWND,
            ctypes.c_int,
            ctypes.c_int,
            ctypes.c_int,
            ctypes.c_int,
            wintypes.BOOL,
        ),
        "SetWindowPos": _bind(
            user32,
            "SetWindowPos",
            wintypes.BOOL,
            wintypes.HWND,
            wintypes.HWND,
            ctypes.c_int,
            ctypes.c_int,
            ctypes.c_int,
            ctypes.c_int,
            wintypes.UINT,
        ),
        "GetDpiForWindow": _bind(user32, "GetDpiForWindow", wintypes.UINT, wintypes.HWND),
        "GetWindow": _bind(user32, "GetWindow", wintypes.HWND, wintypes.HWND, wintypes.UINT),
        "GetClassNameW": _bind(user32, "GetClassNameW", ctypes.c_int, wintypes.HWND, wintypes.LPWSTR, ctypes.c_int),
        "GetClientRect": _bind(user32, "GetClientRect", wintypes.BOOL, wintypes.HWND, rect),
        "GetWindowRect": _bind(user32, "GetWindowRect", wintypes.BOOL, wintypes.HWND, rect),
        "MapWindowPoints": _bind(
            user32, "MapWindowPoints", ctypes.c_int, wintypes.HWND, wintypes.HWND, rect, wintypes.UINT
        ),
    }


def _paint_functions(user32: Any) -> dict[str, Any]:
    """Return the functions that paint the dark dialog and measure labels."""
    gdi32 = ctypes.WinDLL("gdi32")
    paint = ctypes.POINTER(_PaintStruct)
    return {
        "GetDC": _bind(user32, "GetDC", wintypes.HDC, wintypes.HWND),
        "ReleaseDC": _bind(user32, "ReleaseDC", ctypes.c_int, wintypes.HWND, wintypes.HDC),
        "SelectObject": _bind(gdi32, "SelectObject", wintypes.HGDIOBJ, wintypes.HDC, wintypes.HGDIOBJ),
        "GetTextExtentPoint32W": _bind(
            gdi32,
            "GetTextExtentPoint32W",
            wintypes.BOOL,
            wintypes.HDC,
            wintypes.LPCWSTR,
            ctypes.c_int,
            ctypes.POINTER(wintypes.SIZE),
        ),
        "FillRect": _bind(
            user32, "FillRect", ctypes.c_int, wintypes.HDC, ctypes.POINTER(wintypes.RECT), wintypes.HBRUSH
        ),
        "BeginPaint": _bind(user32, "BeginPaint", wintypes.HDC, wintypes.HWND, paint),
        "EndPaint": _bind(user32, "EndPaint", wintypes.BOOL, wintypes.HWND, paint),
        "CreateSolidBrush": _bind(gdi32, "CreateSolidBrush", wintypes.HBRUSH, wintypes.COLORREF),
        "DeleteObject": _bind(gdi32, "DeleteObject", wintypes.BOOL, wintypes.HGDIOBJ),
        "SetTextColor": _bind(gdi32, "SetTextColor", wintypes.COLORREF, wintypes.HDC, wintypes.COLORREF),
        "SetBkColor": _bind(gdi32, "SetBkColor", wintypes.COLORREF, wintypes.HDC, wintypes.COLORREF),
    }


def _theme_functions(subclass_proc: Any) -> dict[str, Any]:
    """Return the functions that subclass the dialog and turn it dark."""
    comctl32 = ctypes.WinDLL("comctl32")
    uxtheme = ctypes.WinDLL("uxtheme")
    dwmapi = ctypes.WinDLL("dwmapi")
    return {
        "SetWindowSubclass": _bind(
            comctl32, "SetWindowSubclass", wintypes.BOOL, wintypes.HWND, subclass_proc, ctypes.c_size_t, ctypes.c_size_t
        ),
        "RemoveWindowSubclass": _bind(
            comctl32, "RemoveWindowSubclass", wintypes.BOOL, wintypes.HWND, subclass_proc, ctypes.c_size_t
        ),
        "DefSubclassProc": _bind(
            comctl32, "DefSubclassProc", wintypes.LPARAM, wintypes.HWND, wintypes.UINT, wintypes.WPARAM, wintypes.LPARAM
        ),
        "SetWindowTheme": _bind(
            uxtheme, "SetWindowTheme", ctypes.c_long, wintypes.HWND, wintypes.LPCWSTR, wintypes.LPCWSTR
        ),
        "DwmSetWindowAttribute": _bind(
            dwmapi,
            "DwmSetWindowAttribute",
            ctypes.c_long,
            wintypes.HWND,
            wintypes.DWORD,
            ctypes.c_void_p,
            wintypes.DWORD,
        ),
    }
