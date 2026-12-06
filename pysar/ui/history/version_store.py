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

# The base is read again for every version, so it's compressed for speed over
# size. Streams barely compress anyway.
BASE_LEVEL = 1

# Windows refuses to open a file while write_atomically() replaces it. A read
# waits this long before it tries again.
REPLACED_RETRY_SECONDS = 0.02
REPLACED_RETRIES = 10


@dataclass(frozen=True)
class Version:
    """One stored version of a base: the file as opened or as saved.

    created is in seconds since the epoch and size is the archive's byte
    count. path is the file the version was opened from or saved to. name is
    what the user called the version, if anything. kind is "opened" for the
    base and "saved" for later versions. parent is the preceding version's ID,
    or None for the base.
    """

    id: str
    created: float
    sha256: str
    size: int
    path: str

    kind: str
    name: str | None = None

    # The SHA-256 of each external file that Pysar saved over, by stored
    # path. A path that isn't listed has its original content.
    files: dict[str, str] = field(default_factory=dict)
    parent: str | None = None
    branch: str = MAIN


@dataclass(frozen=True)
class Branch:
    """A named line of versions.

    head is the ID of the branch's newest version. start is the ID of the
    version that the branch was made at.
    """

    name: str
    head: str
    start: str


@dataclass(frozen=True)
class Recovery:
    """A snapshot of an archive's unsaved work.

    created is in seconds since the epoch and size is the archive's byte
    count. path is the file that the unsaved work belongs to. files holds the
    SHA-256 of each external file's unsaved content, by stored path.
    """

    created: float
    size: int
    path: str
    files: dict[str, str] = field(default_factory=dict)


class VersionStore:
    """Disk storage for original archives, saved versions and recovery data.

    Each original archive is identified by its SHA-256 digest. Later versions
    and recovery snapshots are stored as deltas against that original. External
    file contents are stored separately and referenced by their own digest.
    """

    def __init__(self, root: Path) -> None:
        self.root = root
        self._base_cache: tuple[str, bytes] | None = None

    def base_of(self, sha256: str) -> str | None:
        """Return the ID of the base that has a version with this SHA-256.

        The result is None for content the store has never kept.
        """
        return self._index().get(sha256)

    def start(self, data: bytes, path: Path) -> str:
        """Store an original archive and return its base ID.

        A new base uses the content's SHA-256 digest as its ID. If this content
        already belongs to a stored version, return the existing base ID.
        """
        sha256 = hashlib.sha256(data).hexdigest()
        known = self.base_of(sha256)
        if known is not None:
            return known

        folder = self.root / sha256
        folder.mkdir(parents=True, exist_ok=True)
        compressed = zstandard.ZstdCompressor(level=BASE_LEVEL).compress(data)
        write_atomically(folder / BASE, compressed)
        first = Version("v1", time.time(), sha256, len(data), str(path), "opened")
        branches = {MAIN: {"head": first.id, "start": first.id}}
        self._write_manifest(
            sha256, {"versions": [asdict(first)], "recovery": None, "branches": branches, "current": MAIN}
        )
        self._index_version(sha256, sha256)
        return sha256

    def versions(self, base: str) -> list[Version]:
        """Return the base's versions, the oldest first."""
        return [Version(**version) for version in self._manifest(base)["versions"]]

    def add(
        self, base: str, data: bytes, path: Path, name: str | None = None, files: dict[str, str] | None = None
    ) -> Version:
        """Keep a saved file as the newest version of the current branch.

        Return the current head if the archive and external files are unchanged
        and no name was provided. Otherwise create a new version.

        Args:
            files: Map stored external paths to content digests returned by
                keep_file(). Pass None to retain the current head's mapping.
        """
        sha256 = hashlib.sha256(data).hexdigest()
        manifest = self._manifest(base)
        versions = [Version(**version) for version in manifest["versions"]]
        current = manifest["current"]
        branch = manifest["branches"][current]
        for head in versions:
            if head.id == branch["head"]:
                break
        else:
            raise StopIteration

        files = head.files if files is None else files
        if head.sha256 == sha256 and head.files == files and name is None:
            return head

        number = max(int(version.id[1:]) for version in versions) + 1
        version = Version(
            f"v{number}", time.time(), sha256, len(data), str(path), "saved", name, files, head.id, current
        )
        original = self._base(base)
        delta = deltas.encode(original, data)
        write_atomically(self.root / base / f"{version.id}.delta", delta)
        manifest["versions"].append(asdict(version))
        branch["head"] = version.id
        self._write_manifest(base, manifest)
        self._index_version(sha256, base)
        return version

    def read(self, base: str, version: str) -> bytes:
        """Return the file content of one of the base's versions.

        Raises:
            KeyError: If the base has no such version.
            FormatError: If the stored delta is damaged.
        """
        if not any(each.id == version for each in self.versions(base)):
            raise KeyError(f"base {base[:12]} has no version {version!r}")

        if version == "v1":
            return self._base(base)

        original = self._base(base)
        delta = (self.root / base / f"{version}.delta").read_bytes()
        return deltas.decode(original, delta)

    def head(self, base: str) -> Version:
        """Return the current branch's newest version."""
        manifest = self._manifest(base)
        head = manifest["branches"][manifest["current"]]["head"]
        for version in manifest["versions"]:
            if version["id"] == head:
                return Version(**version)

        raise StopIteration

    def branches(self, base: str) -> tuple[list[Branch], str]:
        """Return branches in creation order and the current branch's name.

        The list includes each branch's name, head version and starting version.
        """
        manifest = self._manifest(base)
        branches = [Branch(name, **branch) for name, branch in manifest["branches"].items()]
        return branches, manifest["current"]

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
        """Make a branch current and return it, so the caller knows its head.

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
        branches = {}
        for each, value in manifest["branches"].items():
            renamed = new_name if each == name else each
            branches[renamed] = value
        manifest["branches"] = branches
        if manifest["current"] == name:
            manifest["current"] = new_name
        for version in manifest["versions"]:
            if version.get("branch", MAIN) == name:
                version["branch"] = new_name
        self._write_manifest(base, manifest)

    def delete_branch(self, base: str, name: str) -> list[str]:
        """Delete a branch and versions no remaining branch can reach.

        Return the deleted versions' IDs.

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
        """Map stored paths to the SHA-256 of their content as of a version.

        Only the external files that Pysar saved over are listed.
        """
        for each in self.versions(base):
            if each.id == version:
                files = dict(self._manifest(base).get("originals", {}))
                files.update(each.files)
                return files

        raise KeyError(f"base {base[:12]} has no version {version!r}")

    def keep_file(self, base: str, data: bytes) -> str:
        """Keep an external file's content.

        Returns:
            The content's SHA-256. read_file() takes it.
        """
        sha256 = hashlib.sha256(data).hexdigest()
        stored = self.root / base / FILES / f"{sha256}.zst"
        if not stored.exists():
            stored.parent.mkdir(parents=True, exist_ok=True)
            compressed = zstandard.ZstdCompressor(level=BASE_LEVEL).compress(data)
            write_atomically(stored, compressed)
        return sha256

    def keep_original(self, base: str, path: str, data: bytes) -> None:
        """Keep an external file's content before Pysar first saves over it.

        Later calls for the same file do nothing.
        """
        manifest = self._manifest(base)
        originals = manifest.setdefault("originals", {})
        if path not in originals:
            originals[path] = self.keep_file(base, data)
            self._write_manifest(base, manifest)

    def has_original(self, base: str, path: str) -> bool:
        return path in self._manifest(base).get("originals", {})

    def read_file(self, base: str, sha256: str) -> bytes:
        """Return an external file's content that keep_file() kept.

        Raises:
            FileNotFoundError: If no content with this SHA-256 is kept.
        """
        compressed = (self.root / base / FILES / f"{sha256}.zst").read_bytes()
        return zstandard.ZstdDecompressor().decompress(compressed)

    def kept_changes(self, base: str, key: str) -> Any:
        """Return the comparison that keep_changes() kept under key, or None."""
        try:
            text = _read_text(self.root / base / CHANGES / f"{key}.json")
            return json.loads(text)
        except (FileNotFoundError, ValueError):
            return None

    def keep_changes(self, base: str, key: str, changes: Any) -> None:
        """Store a comparison of two versions under the given cache key.

        The key identifies both versions and the comparison format. An existing
        comparison under the same key is replaced.
        """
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
            files: The SHA-256 of each external file's unsaved content, by
                stored path. Keep the content itself with keep_file() first.
                Pass None when the snapshot has no unsaved external files.
        """
        original = self._base(base)
        delta = deltas.encode(original, data)
        write_atomically(self.root / base / RECOVERY, delta)
        manifest = self._manifest(base)
        recovery = Recovery(time.time(), len(data), str(path), files or {})
        manifest["recovery"] = asdict(recovery)
        self._write_manifest(base, manifest)

    def recovery(self, base: str) -> Recovery | None:
        stored = self._manifest(base).get("recovery")
        if not stored:
            return None

        return Recovery(**stored)

    def read_recovery(self, base: str) -> bytes:
        """Return the file content of the base's unsaved work.

        Raises:
            FileNotFoundError: If the base has no recovery snapshot.
            FormatError: If the snapshot is damaged.
        """
        original = self._base(base)
        delta = (self.root / base / RECOVERY).read_bytes()
        return deltas.decode(original, delta)

    def drop_recovery(self, base: str) -> None:
        manifest = self._manifest(base)
        if manifest.get("recovery") is None:
            return

        manifest["recovery"] = None
        self._write_manifest(base, manifest)
        (self.root / base / RECOVERY).unlink(missing_ok=True)

    def recoveries(self) -> dict[str, Recovery]:
        """Return every base's recovery snapshot, by base ID."""
        found = {}
        for base in set(self._index().values()):
            recovery = self.recovery(base)
            if recovery is not None:
                found[base] = recovery
        return found

    def forget(self, base: str) -> None:
        """Delete all stored data for a base."""
        index = {sha256: owner for sha256, owner in self._index().items() if owner != base}
        write_atomically(self.root / INDEX, json.dumps(index))
        shutil.rmtree(self.root / base, ignore_errors=True)
        if self._base_cache is not None and self._base_cache[0] == base:
            self._base_cache = None

    def _base(self, base: str) -> bytes:
        if self._base_cache is None or self._base_cache[0] != base:
            compressed = (self.root / base / BASE).read_bytes()
            data = zstandard.ZstdDecompressor().decompress(compressed)
            self._base_cache = (base, data)
        return self._base_cache[1]

    def _index(self) -> dict[str, str]:
        try:
            text = _read_text(self.root / INDEX)
            return json.loads(text)
        except FileNotFoundError:
            return {}

    def _index_version(self, sha256: str, base: str) -> None:
        self.root.mkdir(parents=True, exist_ok=True)
        index = self._index()
        index[sha256] = base
        write_atomically(self.root / INDEX, json.dumps(index))

    def _manifest(self, base: str) -> dict[str, Any]:
        text = _read_text(self.root / base / MANIFEST)
        manifest: dict[str, Any] = json.loads(text)
        if "branches" not in manifest:
            versions = manifest["versions"]
            for earlier, later in zip(versions, versions[1:], strict=False):
                later.setdefault("parent", earlier["id"])
            manifest["branches"] = {MAIN: {"head": versions[-1]["id"], "start": versions[0]["id"]}}
            manifest["current"] = MAIN
        return manifest

    @staticmethod
    def _free_name(manifest: dict[str, Any], name: str) -> str:
        """Return a new branch's name with its extra spaces removed.

        Raises:
            ValueError: If the name is blank, too long or taken.
        """
        cleaned = " ".join(name.split())
        if not cleaned or len(cleaned) > BRANCH_NAME_LIMIT:
            raise ValueError(f"branch names have 1 to {BRANCH_NAME_LIMIT} characters, got {name!r}")

        if cleaned in manifest["branches"]:
            raise ValueError(f"a branch named {cleaned!r} exists")

        return cleaned

    def _write_manifest(self, base: str, manifest: dict[str, Any]) -> None:
        write_atomically(self.root / base / MANIFEST, json.dumps(manifest, indent=1))


def _read_text(path: Path) -> str:
    """Read UTF-8 text with retries for concurrent atomic file replacement.

    Windows may temporarily deny access while another thread replaces the
    file. Other read errors are propagated immediately.
    """
    for _ in range(REPLACED_RETRIES):
        try:
            return path.read_text(encoding="utf-8")
        except PermissionError:
            time.sleep(REPLACED_RETRY_SECONDS)
    return path.read_text(encoding="utf-8")
