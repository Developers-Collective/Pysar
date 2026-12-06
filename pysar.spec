# PyInstaller spec for Pysar on Windows and Linux.
#   pyinstaller pysar.spec   (after `npm run build` in pysar/ui/web)
#
# Windows gets one windowed .exe. Linux gets a folder that takes the GTK stack from the
# system (scripts/linux/packaging/system_libs.py, Pysar issue #2). A one-file build would
# unpack itself to /tmp on every start, and some systems mount /tmp noexec.
import sys
from pathlib import Path

from PyInstaller.utils.hooks import collect_submodules

REPO = Path(SPECPATH)
LINUX = sys.platform.startswith("linux")
PLATFORM = {"win32": "win32", "darwin": "macos"}.get(sys.platform, "gtk")
PAGE = REPO / "pysar" / "ui" / "web" / "dist"
if not (PAGE / "index.html").is_file():
    raise SystemExit(f"no UI build in {PAGE}. Run `npm run build` in pysar/ui/web first")

hooks = []
if LINUX:
    sys.path.insert(0, str(REPO / "scripts" / "linux" / "packaging"))
    from system_libs import GTK_RUNTIME_HOOKS, from_system, system_data  # noqa: E402

    # The system's typelibs, wherever the distro keeps them
    hooks.append(str(REPO / "scripts" / "linux" / "packaging" / "rth_system_typelibs.py"))

a = Analysis(
    [str(REPO / "pysar.py")],
    pathex=[str(REPO)],
    datas=[
        (str(PAGE), "pysar/ui/web/dist"),
        (str(REPO / "pysar" / "ui" / "web" / "shared" / "commands.json"), "pysar/ui/web/shared"),
        (str(REPO / "gui_lib" / "web"), "gui_lib/web"),
        (str(REPO / "resources"), "resources"),
    ],
    # gui_lib imports its platform package at runtime, and pysar_core imports some of its
    # features lazily. PyInstaller can't see either.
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
    exe = EXE(pyz, a.scripts, [], exclude_binaries=True, name="Pysar", console=False)
    COLLECT(exe, a.binaries, a.datas, name="Pysar")
else:
    exe = EXE(pyz, a.scripts, a.binaries, a.datas, [], name="Pysar", console=False,
              icon=str(REPO / "resources" / "logo" / "pysar.ico"))
