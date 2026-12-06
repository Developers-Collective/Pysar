import os
import subprocess
import sys
import threading
import time
from pathlib import Path

# Cache memory readings for five seconds, paired with their monotonic timestamp.
MEMORY_SECONDS = 5.0
_measured: tuple[float, tuple[int, int] | None] | None = None
_measured_lock = threading.Lock()


def memory() -> tuple[int, int] | None:
    """Return (total, available) physical memory in bytes, None if unknown.

    Reuse readings for MEMORY_SECONDS to avoid repeated system queries. On
    macOS, each measurement starts a vm_stat subprocess.
    """
    global _measured
    with _measured_lock:
        if _measured is not None and time.monotonic() - _measured[0] < MEMORY_SECONDS:
            return _measured[1]

    found = measure()
    with _measured_lock:
        _measured = (time.monotonic(), found)
    return found


def measure() -> tuple[int, int] | None:
    """Return (total, available) physical memory in bytes, None if unknown.

    On macOS this runs vm_stat in a subprocess.
    """
    try:
        if sys.platform == "win32":
            return _windows_memory()

        if sys.platform == "darwin":
            return _mac_memory()

        return _linux_memory()
    except (OSError, ValueError, AttributeError, IndexError, subprocess.SubprocessError):
        return None


def _mac_memory() -> tuple[int, int]:
    total = os.sysconf("SC_PHYS_PAGES") * os.sysconf("SC_PAGE_SIZE")
    text = subprocess.run(["vm_stat"], capture_output=True, text=True, timeout=2, check=True).stdout
    page = int(text.split("page size of ")[1].split(" ")[0])
    counts = {}
    for line in text.splitlines()[1:]:
        if ":" not in line:
            continue

        name, value = line.split(":", 1)
        counts[name.strip()] = int(value.strip().rstrip("."))

    # Count free pages plus those the system can reclaim immediately.
    reclaimable = ("Pages free", "Pages inactive", "Pages speculative", "Pages purgeable")
    free = sum(counts.get(name, 0) for name in reclaimable)
    return total, free * page


def _linux_memory() -> tuple[int, int]:
    values = {}
    for line in Path("/proc/meminfo").read_text().splitlines():
        name, _, value = line.partition(":")
        values[name] = int(value.split()[0]) * 1024
    return values["MemTotal"], values["MemAvailable"]


def _windows_memory() -> tuple[int, int]:
    import ctypes

    class MemoryStatus(ctypes.Structure):
        _fields_ = [
            ("dwLength", ctypes.c_ulong),
            ("dwMemoryLoad", ctypes.c_ulong),
            ("ullTotalPhys", ctypes.c_ulonglong),
            ("ullAvailPhys", ctypes.c_ulonglong),
            ("ullTotalPageFile", ctypes.c_ulonglong),
            ("ullAvailPageFile", ctypes.c_ulonglong),
            ("ullTotalVirtual", ctypes.c_ulonglong),
            ("ullAvailVirtual", ctypes.c_ulonglong),
            ("ullAvailExtendedVirtual", ctypes.c_ulonglong),
        ]

    status = MemoryStatus()
    status.dwLength = ctypes.sizeof(MemoryStatus)
    if not ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(status)):  # type: ignore[attr-defined]
        raise OSError("GlobalMemoryStatusEx failed")

    return status.ullTotalPhys, status.ullAvailPhys


def footprint() -> int | None:
    """Return the process's memory usage in bytes, or None if unavailable.

    Windows reports private committed memory. Linux reports resident memory
    excluding shared pages. On macOS the result is peak resident memory, so it
    does not decrease when memory is released.
    """
    try:
        if sys.platform == "win32":
            import ctypes
            from ctypes import wintypes

            class Counters(ctypes.Structure):
                _fields_ = [
                    ("cb", wintypes.DWORD),
                    ("PageFaultCount", wintypes.DWORD),
                    ("PeakWorkingSetSize", ctypes.c_size_t),
                    ("WorkingSetSize", ctypes.c_size_t),
                    ("QuotaPeakPagedPoolUsage", ctypes.c_size_t),
                    ("QuotaPagedPoolUsage", ctypes.c_size_t),
                    ("QuotaPeakNonPagedPoolUsage", ctypes.c_size_t),
                    ("QuotaNonPagedPoolUsage", ctypes.c_size_t),
                    ("PagefileUsage", ctypes.c_size_t),
                    ("PeakPagefileUsage", ctypes.c_size_t),
                    ("PrivateUsage", ctypes.c_size_t),
                ]

            kernel = ctypes.WinDLL("kernel32")
            kernel.GetCurrentProcess.restype = wintypes.HANDLE
            kernel.K32GetProcessMemoryInfo.argtypes = [wintypes.HANDLE, ctypes.c_void_p, wintypes.DWORD]
            counters = Counters()
            counters.cb = ctypes.sizeof(counters)
            process = kernel.GetCurrentProcess()
            if not kernel.K32GetProcessMemoryInfo(process, ctypes.byref(counters), counters.cb):
                return None

            return int(counters.PrivateUsage)

        if sys.platform == "darwin":
            import resource

            return int(resource.getrusage(resource.RUSAGE_SELF).ru_maxrss)

        # Exclude shared resident pages, such as mapped file data.
        pages = Path("/proc/self/statm").read_text().split()
        return (int(pages[1]) - int(pages[2])) * os.sysconf("SC_PAGE_SIZE")
    except (OSError, ValueError, AttributeError, IndexError):
        return None
