import os

# The bundled libgirepository knows the build machine's typelib directory.
# Add other distributions' directories before gi loads the system GTK stack.
FOLDERS = (
    "/usr/lib64/girepository-1.0",  # Fedora, openSUSE
    "/usr/lib/girepository-1.0",  # Arch
    "/usr/lib/x86_64-linux-gnu/girepository-1.0",  # Debian, Ubuntu
    "/usr/lib/aarch64-linux-gnu/girepository-1.0",
    "/usr/local/lib/girepository-1.0",
)

_existing = [folder for folder in FOLDERS if os.path.isdir(folder)]
if os.environ.get("GI_TYPELIB_PATH"):
    _existing.append(os.environ["GI_TYPELIB_PATH"])

if _existing:
    os.environ["GI_TYPELIB_PATH"] = os.pathsep.join(_existing)
