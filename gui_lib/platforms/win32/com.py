import ctypes
import uuid
from ctypes import POINTER, WINFUNCTYPE, byref, c_void_p
from typing import Any

HRESULT = ctypes.HRESULT

# IUnknown's methods come first in every vtable.
QUERY_INTERFACE = 0
RELEASE = 2


class GUID(ctypes.Structure):
    """A GUID as COM passes it."""

    _fields_ = [
        ("data1", ctypes.c_uint32),
        ("data2", ctypes.c_uint16),
        ("data3", ctypes.c_uint16),
        ("data4", ctypes.c_ubyte * 8),
    ]


def guid(text: str) -> GUID:
    return GUID.from_buffer_copy(uuid.UUID(text).bytes_le)


class ComObject:
    """An interface pointer that this code owns a reference to.

    release() gives the reference back. get() and cast() hand out new
    references of the same Python class.
    """

    def __init__(self, pointer: c_void_p) -> None:
        self.pointer = pointer

    def call(self, index: int, *args: tuple[Any, Any]) -> None:
        """Call the method at index with (ctypes type, value) arguments.

        Raises:
            OSError: If the method returns a failed HRESULT.
        """
        vtable = ctypes.cast(self.pointer, POINTER(POINTER(c_void_p))).contents
        method = WINFUNCTYPE(HRESULT, c_void_p, *(kind for kind, _ in args))(vtable[index])
        method(self.pointer, *(value for _, value in args))

    def get(self, index: int) -> Any:
        """Call a getter at index that hands out an interface pointer."""
        out = c_void_p()
        self.call(index, (POINTER(c_void_p), byref(out)))
        return type(self)(out)

    def cast(self, iid: str) -> Any:
        out = c_void_p()
        self.call(QUERY_INTERFACE, (POINTER(GUID), byref(guid(iid))), (POINTER(c_void_p), byref(out)))
        return type(self)(out)

    def release(self) -> None:
        if self.pointer:
            vtable = ctypes.cast(self.pointer, POINTER(POINTER(c_void_p))).contents
            WINFUNCTYPE(ctypes.c_ulong, c_void_p)(vtable[RELEASE])(self.pointer)
            self.pointer = c_void_p()
