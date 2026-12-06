from dataclasses import dataclass

from pysar.ui.wording.words import plural, quoted

LOST = "Unsaved changes will be lost."


@dataclass(frozen=True)
class Question:
    """Title, body text and button labels for Window.message_box()."""

    title: str
    detail: str
    buttons: tuple[str, ...]


def review_unsaved(count: int, quitting: bool) -> Question:
    """Build the prompt for closing or quitting with unsaved archives."""
    leaving = "quitting" if quitting else "closing the window"

    return Question(
        f"Review changes to {plural(count, 'archive')} before {leaving}?",
        "Discarding loses all unsaved changes.",
        ("Review changes…", "Discard changes", "Cancel"),
    )


def discard_drafts(name: str) -> Question:
    """Build the prompt for closing an archive with unapplied MML drafts."""
    return Question(
        f"Discard unapplied sequence edits to {quoted(name)}?",
        "Apply them before saving to keep them.",
        ("Keep editing", "Discard edits"),
    )


def save_before_closing(name: str, container: str | None = None) -> Question:
    """Build the save prompt shown before closing an archive.

    Pass container when the archive lives inside a ROM or folder archive.
    """
    detail = LOST
    if container:
        detail = f"It saves to {quoted(container)}. {LOST}"

    return Question(
        f"Save changes to {quoted(name)}?",
        detail,
        ("Save", "Don't save", "Cancel"),
    )


def save_before_switching(name: str) -> Question:
    """Build the save prompt for switching to another archive version."""
    return Question(
        f"Save changes to {quoted(name)} before switching?",
        LOST,
        ("Save", "Don't save", "Cancel"),
    )


def restore_version(version: str | None, name: str) -> Question:
    """Build the confirmation for restoring a version over unsaved edits."""
    asked = "Restore this version?"
    if version:
        asked = f"Restore {quoted(version)}?"

    return Question(
        asked,
        f"Unsaved changes to {quoted(name)} will be lost.",
        ("Restore", "Cancel"),
    )


def delete_branch(name: str) -> Question:
    """Build the confirmation for permanently deleting a version branch."""
    return Question(
        f"Delete {quoted(name)}?",
        "Versions only this branch has are deleted with it.",
        ("Delete", "Cancel"),
    )
