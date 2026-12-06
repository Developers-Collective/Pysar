import re

# Bundling an older C++ runtime broke the system's WebKitGTK in issue #2.
# GTK and its dependencies must come from the same system installation.
# These prefixes match library filenames in PyInstaller's bundle manifest.
SYSTEM_LIBRARIES = (
    "libstdc++",
    "libgcc_s",
    "libglib-2.0",
    "libgobject-2.0",
    "libgio-2.0",
    "libgmodule-2.0",
    "libgthread-2.0",
    "libgtk-3",
    "libgdk-3",
    "libgdk_pixbuf-2.0",
    "libwebkit2gtk",
    "libjavascriptcoregtk",
    "libsoup",
    "libpango",
    "libharfbuzz",
    "libcairo",
    "libpixman",
    "libfontconfig",
    "libfreetype",
    "libfribidi",
    "libthai",
    "libdatrie",
    "libgraphite2",
    "libpng",
    "libjpeg",
    "libtiff",
    "libwebp",
    "libsharpyuv",
    "libatk",
    "libatspi",
    "libepoxy",
    "libicu",
    "libxml2",
    "libxslt",
    "libsecret",
    "libenchant",
    "libhyphen",
    "libwoff2",
    "libmanette",
    "libgstreamer",
    "libgst",
    "liborc",
    "libsqlite3",
    "libsystemd",
    "libdbus",
    "libmount",
    "libblkid",
    "libselinux",
    "libpcre",
    "libz.",
    "liblzma",
    "libbrotli",
    "libexpat",
    "libgcrypt",
    "libgpg-error",
    "libtasn1",
    "libnettle",
    "libhogweed",
    "libgnutls",
    "libp11-kit",
    "libidn2",
    "libunistring",
    "libpsl",
    "libnghttp2",
    "libgmp",
    "liblcms2",
    "libavif",
    "libjxl",
    "libdav1d",
    "libseccomp",
    "libbsd",
    "libmd.",
    "libuuid",
    "libwayland",
    "libX",
    "libxcb",
    "libxkbcommon",
    "libEGL",
    "libGL",
    "libGLX",
    "libGLdispatch",
    "libgbm",
    "libdrm",
)

# Use the system's GTK resources too. Its libraries expect matching typelibs,
# image loaders and schemas. Drop the hooks that redirect GTK to bundled data.
SYSTEM_DATA = re.compile(
    r"^(gi_typelibs|lib/gdk-pixbuf|lib/gio|share/glib-2\.0|share/icons|share/themes|share/locale)/"
)
GTK_RUNTIME_HOOKS = ("pyi_rth_gi", "pyi_rth_gdkpixbuf", "pyi_rth_gtk", "pyi_rth_glib", "pyi_rth_gio")


def from_system(name: str) -> bool:
    """Return whether a bundled library must use the system's copy instead."""
    filename = name.rsplit("/", 1)[-1]
    return filename.startswith(SYSTEM_LIBRARIES)


def system_data(name: str) -> bool:
    """Return whether a bundle path holds resources supplied by system GTK."""
    return bool(SYSTEM_DATA.match(name))
