"""Store the versions of an archive's file and a snapshot of its unsaved work.

Versions belong to a base: the file as Pysar first opened it. Each base has a folder named after its SHA-256 under
the store's root, with a copy of the base, each version as a delta from it (pysar_core.formats.deltas) and a manifest.
The root's index maps every stored version's SHA-256 to its base. A file that opens again continues its base's
history, wherever it moved since.

Versions form branches like git's. Each version has the version it was saved on top of as its parent. A branch has a
head, its newest version, and a start, the version it was made at. One branch is current, and saving adds to it.
The base starts out on MAIN. Manifests from before branches read as one line of versions on MAIN.

An archive's external files, like streams, are kept once Pysar saves over them: the file as it was before in the
base's originals, and each version's content by SHA-256 in the files folder, compressed. Version.files and
Recovery.files map stored paths to that content. A path that isn't in them has its original content.

Comparisons of two versions are kept in the changes folder, since versions don't change.

A recovery snapshot holds an archive's unsaved work. Pysar removes it when the work is saved or discarded, so one
left over after a start means the last run ended unexpectedly.

Not thread-safe: Versions (versions.py) uses one store from one thread. The files are written atomically.
"""

import hashlib
import json
import shutil
import time
from dataclasses import asdict, dataclass, field
from pathlib import Path
from typing import Any

import zstandard
from pysar_core.formats import deltas

from pysar.ui.common import write_atomically

MAIN = "main"
BRANCH_NAME_LIMIT = 60
INDEX = "index.json"
MANIFEST = "manifest.json"
BASE = "base.zst"
RECOVERY = "recovery.delta"
FILES = "files"
CHANGES = "changes"
# The base is read again for every version, so it's compressed for speed over size. Streams barely compress anyway.
BASE_LEVEL = 1


@dataclass(frozen=True)
class Version:
    id: str
    # Seconds since the epoch
    created: float
    sha256: str
    size: int
    # The file it was opened from or saved to
    path: str
    # "opened" for the base itself, "saved" for a save
    kind: str
    # A name the user gave it, None for none
    name: str | None = None
    # The content of the external files Pysar saved over, by stored path
    files: dict[str, str] = field(default_factory=dict)
    # The version this one was saved on top of, None for the base itself
    parent: str | None = None
    # The branch it was saved on
    branch: str = MAIN


@dataclass(frozen=True)
class Branch:
    name: str
    # Its newest version
    head: str
    # The version it was made at
    start: str


@dataclass(frozen=True)
class Recovery:
    created: float
    size: int
    # The file the unsaved work belongs to
    path: str
    # The external files' unsaved content, by stored path
    files: dict[str, str] = field(default_factory=dict)


class VersionStore:
    def __init__(self, root: Path) -> None:
        self.root = root
        self._base_cache: tuple[str, bytes] | None = None

    def base_of(self, sha256: str) -> str | None:
        """The base a file with this SHA-256 is a version of, or None."""
        return self._index().get(sha256)

    def start(self, data: bytes, path: Path) -> str:
        """Keep a file as a new base. Returns the base's id, its SHA-256.

        A file already in the store keeps its base.
        """
        sha256 = hashlib.sha256(data).hexdigest()
        known = self.base_of(sha256)
        if known is not None:
            return known
        folder = self.root / sha256
        folder.mkdir(parents=True, exist_ok=True)
        write_atomically(folder / BASE, zstandard.ZstdCompressor(level=BASE_LEVEL).compress(data))
        first = Version("v1", time.time(), sha256, len(data), str(path), "opened")
        branches = {MAIN: {"head": first.id, "start": first.id}}
        self._write_manifest(sha256, {"versions": [asdict(first)], "recovery": None, "branches": branches,
                                      "current": MAIN})
        self._index_version(sha256, sha256)
        return sha256

    def versions(self, base: str) -> list[Version]:
        """The base's versions, the oldest first."""
        return [Version(**version) for version in self._manifest(base)["versions"]]

    def add(self, base: str, data: bytes, path: Path, name: str | None = None,
            files: dict[str, str] | None = None) -> Version:
        """Keep a saved file as the newest version of the current branch.

        Saving the branch's head again adds no version. Returns the head then.

        Args:
            files: The external files' content (keep_file()) by stored path. None keeps the head's.
        """
        sha256 = hashlib.sha256(data).hexdigest()
        manifest = self._manifest(base)
        versions = [Version(**version) for version in manifest["versions"]]
        current = manifest["current"]
        branch = manifest["branches"][current]
        head = next(version for version in versions if version.id == branch["head"])
        files = head.files if files is None else files
        if head.sha256 == sha256 and head.files == files and name is None:
            return head
        number = max(int(version.id[1:]) for version in versions) + 1
        version = Version(f"v{number}", time.time(), sha256, len(data), str(path), "saved", name, files, head.id,
                          current)
        write_atomically(self.root / base / f"{version.id}.delta", deltas.encode(self._base(base), data))
        manifest["versions"].append(asdict(version))
        branch["head"] = version.id
        self._write_manifest(base, manifest)
        self._index_version(sha256, base)
        return version

    def read(self, base: str, version: str) -> bytes:
        """The file content of one of the base's versions.

        Raises:
            KeyError: If the base has no such version.
            FormatError: If the stored delta is damaged.
        """
        if not any(each.id == version for each in self.versions(base)):
            raise KeyError(f"base {base[:12]} has no version {version!r}")
        if version == "v1":
            return self._base(base)
        return deltas.decode(self._base(base), (self.root / base / f"{version}.delta").read_bytes())

    def head(self, base: str) -> Version:
        """The current branch's newest version"""
        manifest = self._manifest(base)
        head = manifest["branches"][manifest["current"]]["head"]
        return next(Version(**version) for version in manifest["versions"] if version["id"] == head)

    def branches(self, base: str) -> tuple[list[Branch], str]:
        """The base's branches in the order they were made, and the current one's name."""
        manifest = self._manifest(base)
        return [Branch(name, **branch) for name, branch in manifest["branches"].items()], manifest["current"]

    def create_branch(self, base: str, name: str, at: str) -> Branch:
        """Make a branch at a version and make it current.

        Raises:
            ValueError: If the name is blank, too long or taken.
            KeyError: If the base has no such version.
        """
        manifest = self._manifest(base)
        name = self._free_name(manifest, name)
        if not any(version["id"] == at for version in manifest["versions"]):
            raise KeyError(f"base {base[:12]} has no version {at!r}")
        manifest["branches"][name] = {"head": at, "start": at}
        manifest["current"] = name
        self._write_manifest(base, manifest)
        return Branch(name, at, at)

    def switch_branch(self, base: str, name: str) -> Branch:
        """Make a branch current. Returns it, so its head is known.

        Raises:
            KeyError: If there's no such branch.
        """
        manifest = self._manifest(base)
        branch = manifest["branches"][name]
        manifest["current"] = name
        self._write_manifest(base, manifest)
        return Branch(name, **branch)

    def rename_branch(self, base: str, name: str, new_name: str) -> None:
        """Rename a branch, also on the versions saved on it.

        Raises:
            ValueError: If the new name is blank, too long or taken.
            KeyError: If there's no such branch.
        """
        manifest = self._manifest(base)
        if name not in manifest["branches"]:
            raise KeyError(f"base {base[:12]} has no branch {name!r}")
        new_name = self._free_name(manifest, new_name)
        manifest["branches"] = {new_name if each == name else each: value
                                for each, value in manifest["branches"].items()}
        if manifest["current"] == name:
            manifest["current"] = new_name
        for version in manifest["versions"]:
            if version.get("branch", MAIN) == name:
                version["branch"] = new_name
        self._write_manifest(base, manifest)

    def delete_branch(self, base: str, name: str) -> list[str]:
        """Delete a branch with the versions no other branch leads to. Returns those versions' ids.

        Raises:
            ValueError: If it's the current branch.
            KeyError: If there's no such branch.
        """
        manifest = self._manifest(base)
        if manifest["current"] == name:
            raise ValueError(f"cannot delete the current branch {name!r}")
        del manifest["branches"][name]
        parents = {version["id"]: version.get("parent") for version in manifest["versions"]}
        kept = set()
        for branch in manifest["branches"].values():
            version: str | None = branch["head"]
            while version is not None and version not in kept:
                kept.add(version)
                version = parents.get(version)
        gone = [version["id"] for version in manifest["versions"] if version["id"] not in kept]
        manifest["versions"] = [version for version in manifest["versions"] if version["id"] in kept]
        self._write_manifest(base, manifest)
        for version in gone:
            (self.root / base / f"{version}.delta").unlink(missing_ok=True)
        return gone

    def files_at(self, base: str, version: str) -> dict[str, str]:
        """The content of every external file Pysar saved over, as of a version, by stored path."""
        found = next((each for each in self.versions(base) if each.id == version), None)
        if found is None:
            raise KeyError(f"base {base[:12]} has no version {version!r}")
        return {**self._manifest(base).get("originals", {}), **found.files}

    def keep_file(self, base: str, data: bytes) -> str:
        """Keep an external file's content. Returns its SHA-256, which read_file() takes."""
        sha256 = hashlib.sha256(data).hexdigest()
        stored = self.root / base / FILES / f"{sha256}.zst"
        if not stored.exists():
            stored.parent.mkdir(parents=True, exist_ok=True)
            write_atomically(stored, zstandard.ZstdCompressor(level=BASE_LEVEL).compress(data))
        return sha256

    def keep_original(self, base: str, path: str, data: bytes) -> None:
        """Keep an external file's content from before Pysar first saves over it. Later calls for it do nothing."""
        manifest = self._manifest(base)
        originals = manifest.setdefault("originals", {})
        if path not in originals:
            originals[path] = self.keep_file(base, data)
            self._write_manifest(base, manifest)

    def has_original(self, base: str, path: str) -> bool:
        return path in self._manifest(base).get("originals", {})

    def read_file(self, base: str, sha256: str) -> bytes:
        """An external file's content kept by keep_file().

        Raises:
            FileNotFoundError: If it isn't kept.
        """
        return zstandard.ZstdDecompressor().decompress((self.root / base / FILES / f"{sha256}.zst").read_bytes())

    def kept_changes(self, base: str, key: str) -> Any:
        """A comparison of two versions kept with keep_changes(), or None."""
        try:
            return json.loads((self.root / base / CHANGES / f"{key}.json").read_text(encoding="utf-8"))
        except (FileNotFoundError, ValueError):
            return None

    def keep_changes(self, base: str, key: str, changes: Any) -> None:
        """Keep a comparison of two versions, which never changes. key names the versions and the comparison's form."""
        folder = self.root / base / CHANGES
        folder.mkdir(parents=True, exist_ok=True)
        write_atomically(folder / f"{key}.json", json.dumps(changes))

    def rename(self, base: str, version: str, name: str | None) -> None:
        manifest = self._manifest(base)
        for each in manifest["versions"]:
            if each["id"] == version:
                each["name"] = name
                self._write_manifest(base, manifest)
                return
        raise KeyError(f"base {base[:12]} has no version {version!r}")

    def keep_recovery(self, base: str, data: bytes, path: Path, files: dict[str, str] | None = None) -> None:
        """Keep unsaved work, replacing the last snapshot of it.

        Args:
            files: The external files' unsaved content (keep_file()) by stored path.
        """
        write_atomically(self.root / base / RECOVERY, deltas.encode(self._base(base), data))
        manifest = self._manifest(base)
        manifest["recovery"] = asdict(Recovery(time.time(), len(data), str(path), files or {}))
        self._write_manifest(base, manifest)

    def recovery(self, base: str) -> Recovery | None:
        stored = self._manifest(base).get("recovery")
        return Recovery(**stored) if stored else None

    def read_recovery(self, base: str) -> bytes:
        """The unsaved work's file content.

        Raises:
            FileNotFoundError: If the base has no recovery snapshot.
            FormatError: If the snapshot is damaged.
        """
        return deltas.decode(self._base(base), (self.root / base / RECOVERY).read_bytes())

    def drop_recovery(self, base: str) -> None:
        manifest = self._manifest(base)
        if manifest.get("recovery") is None:
            return
        manifest["recovery"] = None
        self._write_manifest(base, manifest)
        (self.root / base / RECOVERY).unlink(missing_ok=True)

    def recoveries(self) -> dict[str, Recovery]:
        """Every base's recovery snapshot, by base."""
        found = {}
        for base in set(self._index().values()):
            recovery = self.recovery(base)
            if recovery is not None:
                found[base] = recovery
        return found

    def forget(self, base: str) -> None:
        """Delete a base with all its versions."""
        index = {sha256: owner for sha256, owner in self._index().items() if owner != base}
        write_atomically(self.root / INDEX, json.dumps(index))
        shutil.rmtree(self.root / base, ignore_errors=True)
        if self._base_cache is not None and self._base_cache[0] == base:
            self._base_cache = None

    def _base(self, base: str) -> bytes:
        if self._base_cache is None or self._base_cache[0] != base:
            data = zstandard.ZstdDecompressor().decompress((self.root / base / BASE).read_bytes())
            self._base_cache = (base, data)
        return self._base_cache[1]

    def _index(self) -> dict[str, str]:
        try:
            return json.loads((self.root / INDEX).read_text(encoding="utf-8"))
        except FileNotFoundError:
            return {}

    def _index_version(self, sha256: str, base: str) -> None:
        self.root.mkdir(parents=True, exist_ok=True)
        index = self._index()
        index[sha256] = base
        write_atomically(self.root / INDEX, json.dumps(index))

    def _manifest(self, base: str) -> dict[str, Any]:
        manifest: dict[str, Any] = json.loads((self.root / base / MANIFEST).read_text(encoding="utf-8"))
        if "branches" not in manifest:
            versions = manifest["versions"]
            for earlier, later in zip(versions, versions[1:], strict=False):
                later.setdefault("parent", earlier["id"])
            manifest["branches"] = {MAIN: {"head": versions[-1]["id"], "start": versions[0]["id"]}}
            manifest["current"] = MAIN
        return manifest

    @staticmethod
    def _free_name(manifest: dict[str, Any], name: str) -> str:
        """A branch name cleaned of extra spaces.

        Raises:
            ValueError: If it's blank, too long or taken.
        """
        cleaned = " ".join(name.split())
        if not cleaned or len(cleaned) > BRANCH_NAME_LIMIT:
            raise ValueError(f"branch names have 1 to {BRANCH_NAME_LIMIT} characters, got {name!r}")
        if cleaned in manifest["branches"]:
            raise ValueError(f"a branch named {cleaned!r} exists")
        return cleaned

    def _write_manifest(self, base: str, manifest: dict[str, Any]) -> None:
        write_atomically(self.root / base / MANIFEST, json.dumps(manifest, indent=1))
