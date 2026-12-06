# Run pyinstaller pysar.spec after npm run build in pysar/ui/web.
#
# Windows gets one executable. macOS gets an app bundle. Linux gets a folder
# that uses the system's GTK stack. A one-file Linux build would unpack to
# /tmp on every start, but some systems mount /tmp with noexec.
import os
import sys
from pathlib import Path

from packaging.version import Version
from PyInstaller.config import CONF
from PyInstaller.utils.hooks import collect_submodules

REPO = Path(SPECPATH)
LINUX = sys.platform.startswith("linux")
MACOS = sys.platform == "darwin"
PLATFORM = {"win32": "win32", "darwin": "macos"}.get(sys.platform, "gtk")
PAGE = REPO / "pysar" / "ui" / "web" / "dist"
if not (PAGE / "index.html").is_file():
    raise SystemExit(f"no UI build in {PAGE}. Run `npm run build` in pysar/ui/web first")

hooks = []
if LINUX:
    sys.path.insert(0, str(REPO / "scripts"))
    from linux_system_libs import GTK_RUNTIME_HOOKS, from_system, system_data

    hooks.append(str(REPO / "scripts" / "rth_linux_typelibs.py"))

a = Analysis(
    [str(REPO / "pysar.py")],
    pathex=[str(REPO)],
    datas=[
        (str(PAGE), "pysar/ui/web/dist"),
        (str(REPO / "pysar" / "ui" / "web" / "shared" / "commands.json"), "pysar/ui/web/shared"),
        (str(REPO / "gui_lib" / "web"), "gui_lib/web"),
        (str(REPO / "resources"), "resources"),
    ],
    # gui_lib selects its platform at runtime. pysar_core loads some features
    # lazily. PyInstaller can't see these imports.
    hiddenimports=collect_submodules(f"gui_lib.platforms.{PLATFORM}") + collect_submodules("pysar_core"),
    excludes=["pysar.ui.tests", "pytest"],
    runtime_hooks=hooks,
)

pyz = PYZ(a.pure)
if LINUX:
    dropped = [name for name, _, _ in a.binaries if from_system(name)]
    a.binaries = [entry for entry in a.binaries if not from_system(entry[0])]
    a.datas = [entry for entry in a.datas if not system_data(entry[0])]
    a.scripts = [entry for entry in a.scripts if entry[0] not in GTK_RUNTIME_HOOKS]
    print(f"system_libs: left {len(dropped)} libraries to the system", file=sys.stderr)

if LINUX or MACOS:
    exe = EXE(pyz, a.scripts, [], exclude_binaries=True, name="Pysar", console=False)
    collected = COLLECT(exe, a.binaries, a.datas, name="Pysar")
else:
    exe = EXE(
        pyz,
        a.scripts,
        a.binaries,
        a.datas,
        [],
        name="Pysar",
        console=False,
        icon=str(REPO / "resources" / "logo" / "pysar.ico"),
    )

if MACOS:
    sys.path.insert(0, str(REPO))
    from gui_lib.platforms.macos.app_config import write_icns
    from pysar import __version__

    icon = Path(CONF["workpath"]) / "Pysar.icns"
    write_icns(REPO / "resources" / "logo" / "pysar.png", icon)

    # Apple's version fields accept only numbers and dots. Keep the beta
    # suffix in the app's display text and use the workflow run as its build.
    version = Version(__version__)
    bundle_version = f"{version.major}.{version.minor}.{version.micro}"
    BUNDLE(
        collected,
        name="Pysar.app",
        icon=str(icon),
        bundle_identifier="io.github.developers-collective.pysar",
        version=bundle_version,
        info_plist={
            "CFBundleDisplayName": "Pysar",
            "CFBundleVersion": os.environ.get("GITHUB_RUN_NUMBER", bundle_version),
            "CFBundleGetInfoString": f"Pysar {__version__}",
            "LSMinimumSystemVersion": "14.0",
            "NSPrincipalClass": "NSApplication",
        },
    )
