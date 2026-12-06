import ctypes
import logging
import os
from ctypes import POINTER, byref, c_void_p, wintypes
from pathlib import Path

from .com import GUID, HRESULT, ComObject, guid

logger = logging.getLogger(__name__)

SHELL_LINK = "{00021401-0000-0000-c000-000000000046}"
SHELL_LINK_W = "{000214f9-0000-0000-c000-000000000046}"
PROPERTY_STORE = "{886d8eeb-8cf2-4446-8d02-cdba1dbdcf99}"
PERSIST_FILE = "{0000010b-0000-0000-c000-000000000046}"

# The property key PKEY_AppUserModel_ID.
APP_ID_KEY = ("{9f4c2855-9f79-4b39-a8d0-e1d42de1d5f3}", 5)

CLSCTX_INPROC_SERVER = 1
COINIT_APARTMENTTHREADED = 2
VT_LPWSTR = 31

# Method indexes after IUnknown's three, as in ShObjIdl_core.h and propsys.h.
LINK_SET_DESCRIPTION = 7
LINK_SET_WORKING_DIRECTORY = 9
LINK_SET_ICON_LOCATION = 17
LINK_SET_PATH = 20
STORE_SET_VALUE = 6
STORE_COMMIT = 7
FILE_SAVE = 6


class PROPERTYKEY(ctypes.Structure):
    """A shell property's name, like PKEY_AppUserModel_ID."""

    _fields_ = [("fmtid", GUID), ("pid", wintypes.DWORD)]


class PROPVARIANT(ctypes.Structure):
    """A property's value. Only the text variant (VT_LPWSTR) is used here."""

    # The value sits after the type and three reserved words. The padding
    # makes it as long as the real union on 64-bit Windows.
    _fields_ = [
        ("vt", ctypes.c_ushort),
        ("reserved", ctypes.c_ushort * 3),
        ("value", c_void_p),
        ("padding", c_void_p),
    ]


_ole32 = ctypes.WinDLL("ole32")
_ole32.CoInitializeEx.argtypes = [c_void_p, wintypes.DWORD]
_ole32.CoInitializeEx.restype = HRESULT
_ole32.CoUninitialize.argtypes = []
_ole32.CoUninitialize.restype = None
_ole32.CoCreateInstance.argtypes = [POINTER(GUID), c_void_p, wintypes.DWORD, POINTER(GUID), POINTER(c_void_p)]
_ole32.CoCreateInstance.restype = HRESULT


def programs_folder() -> Path:
    """Return the user's Start menu Programs folder."""
    return Path(os.environ["APPDATA"]) / "Microsoft" / "Windows" / "Start Menu" / "Programs"


def write_shortcut(name: str, app_id: str, target: Path, folder: Path | None = None) -> Path:
    """Write or replace the shortcut name.lnk to target, carrying app_id.

    The shortcut takes target's own icon. It goes in the Start menu unless
    folder names another place.

    Returns:
        The shortcut's path.
    """
    path = (folder or programs_folder()) / f"{name}.lnk"
    _ole32.CoInitializeEx(None, COINIT_APARTMENTTHREADED)
    try:
        out = c_void_p()
        _ole32.CoCreateInstance(
            byref(guid(SHELL_LINK)), None, CLSCTX_INPROC_SERVER, byref(guid(SHELL_LINK_W)), byref(out)
        )
        link = ComObject(out)
        try:
            _describe(link, name, target)
            _carry_id(link, app_id)
            saved = link.cast(PERSIST_FILE)
            try:
                saved.call(FILE_SAVE, (wintypes.LPCWSTR, str(path)), (wintypes.BOOL, True))
            finally:
                saved.release()
        finally:
            link.release()
    finally:
        _ole32.CoUninitialize()
    return path


def _describe(link: ComObject, name: str, target: Path) -> None:
    link.call(LINK_SET_PATH, (wintypes.LPCWSTR, str(target)))
    link.call(LINK_SET_WORKING_DIRECTORY, (wintypes.LPCWSTR, str(target.parent)))
    link.call(LINK_SET_DESCRIPTION, (wintypes.LPCWSTR, name))
    link.call(LINK_SET_ICON_LOCATION, (wintypes.LPCWSTR, str(target)), (ctypes.c_int, 0))


def _carry_id(link: ComObject, app_id: str) -> None:
    key = PROPERTYKEY(guid(APP_ID_KEY[0]), APP_ID_KEY[1])
    text = ctypes.create_unicode_buffer(app_id)
    value = PROPVARIANT(VT_LPWSTR, (0, 0, 0), ctypes.cast(text, c_void_p), None)
    store = link.cast(PROPERTY_STORE)
    try:
        store.call(STORE_SET_VALUE, (POINTER(PROPERTYKEY), byref(key)), (POINTER(PROPVARIANT), byref(value)))
        store.call(STORE_COMMIT)
    finally:
        store.release()
