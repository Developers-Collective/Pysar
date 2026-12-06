import logging
from typing import TYPE_CHECKING, Any

import objc
from AppKit import NSImage
from Foundation import NSBundle, NSData, NSMutableDictionary, NSObject

from ...windowing.media import MediaAction, NowPlaying, Pressed

if TYPE_CHECKING:
    from ...windowing.window import Window

logger = logging.getLogger(__name__)

MEDIA_PLAYER = "/System/Library/Frameworks/MediaPlayer.framework"

# Values of MPNowPlayingPlaybackState and MPRemoteCommandHandlerStatus.
STATE_PLAYING = 1
STATE_PAUSED = 2
STATE_STOPPED = 3
HANDLED = 0
FAILED = 200

KEYS = (
    "MPMediaItemPropertyTitle",
    "MPMediaItemPropertyArtist",
    "MPMediaItemPropertyAlbumTitle",
    "MPMediaItemPropertyPlaybackDuration",
    "MPMediaItemPropertyArtwork",
    "MPNowPlayingInfoPropertyElapsedPlaybackTime",
    "MPNowPlayingInfoPropertyPlaybackRate",
)

# The remote commands by their getter on MPRemoteCommandCenter.
COMMANDS = {
    "playCommand": MediaAction.PLAY,
    "pauseCommand": MediaAction.PAUSE,
    "togglePlayPauseCommand": MediaAction.TOGGLE,
    "stopCommand": MediaAction.STOP,
    "nextTrackCommand": MediaAction.NEXT,
    "previousTrackCommand": MediaAction.PREVIOUS,
    "changePlaybackPositionCommand": MediaAction.SEEK,
}


def _framework() -> dict[str, Any]:
    found: dict[str, Any] = {}
    bundle = NSBundle.bundleWithPath_(MEDIA_PLAYER)
    objc.loadBundle("MediaPlayer", found, bundle_path=MEDIA_PLAYER)
    objc.loadBundleVariables(bundle, found, [(key, b"@") for key in KEYS])

    # Without the framework's pyobjc wrapper, pyobjc doesn't know the block's
    # shape: it takes the size asked for and returns an NSImage.
    objc.registerMetaDataForSelector(
        b"MPMediaItemArtwork",
        b"initWithBoundsSize:requestHandler:",
        {
            "arguments": {
                3: {
                    "callable": {
                        "retval": {"type": b"@"},
                        "arguments": {0: {"type": b"^v"}, 1: {"type": b"{CGSize=dd}"}},
                    }
                }
            },
        },
    )
    return found


class GuiMediaCommandTarget(NSObject):
    """Receives one remote command and passes its action on."""

    def initWithAction_pressed_(self, action: MediaAction, pressed: Pressed) -> "GuiMediaCommandTarget":
        self = objc.super(GuiMediaCommandTarget, self).init()
        if self is None:
            return None

        self.action = action
        self.pressed = pressed
        return self

    @objc.typedSelector(b"q@:@")
    def handle_(self, event: Any) -> int:
        try:
            position = event.positionTime() if self.action is MediaAction.SEEK else None
            self.pressed(self.action, position)
            return HANDLED
        except Exception:
            logger.exception("a media command failed")
            return FAILED


class MediaControls:
    """The app's entry in Now Playing and its remote commands."""

    def __init__(self, pressed: Pressed) -> None:
        framework = _framework()
        self._keys = {key: framework[key] for key in KEYS}
        self._artwork_class = framework["MPMediaItemArtwork"]

        # The picture shown and its MPMediaItemArtwork, made once per picture.
        self._artwork: tuple[bytes, Any] | None = None
        self._info = framework["MPNowPlayingInfoCenter"].defaultCenter()
        center = framework["MPRemoteCommandCenter"].sharedCommandCenter()

        self._commands: dict[MediaAction, Any] = {}
        self._targets: list[tuple[Any, Any]] = []
        for getter, action in COMMANDS.items():
            command = getattr(center, getter)()
            target = GuiMediaCommandTarget.alloc().initWithAction_pressed_(action, pressed)
            command.addTarget_action_(target, "handle:")
            command.setEnabled_(True)
            self._commands[action] = command
            self._targets.append((command, target))

    def show(self, now: NowPlaying, window: "Window") -> None:
        """Show now in Now Playing. Every window shares the app's entry."""
        keys = self._keys
        info = NSMutableDictionary.dictionary()
        info[keys["MPMediaItemPropertyTitle"]] = now.title
        info[keys["MPMediaItemPropertyArtist"]] = now.artist
        info[keys["MPMediaItemPropertyAlbumTitle"]] = now.album
        if now.duration is not None:
            info[keys["MPMediaItemPropertyPlaybackDuration"]] = now.duration
        info[keys["MPNowPlayingInfoPropertyElapsedPlaybackTime"]] = now.position
        info[keys["MPNowPlayingInfoPropertyPlaybackRate"]] = 1.0 if now.playing else 0.0
        artwork = self._artwork_of(now.artwork)
        if artwork is not None:
            info[keys["MPMediaItemPropertyArtwork"]] = artwork

        self._commands[MediaAction.PREVIOUS].setEnabled_(now.can_previous)
        self._commands[MediaAction.NEXT].setEnabled_(now.can_next)
        self._commands[MediaAction.SEEK].setEnabled_(now.duration is not None)
        self._info.setNowPlayingInfo_(info)
        self._info.setPlaybackState_(STATE_PLAYING if now.playing else STATE_PAUSED)

    def _artwork_of(self, picture: bytes | None) -> Any:
        if picture is None:
            return None

        if self._artwork is None or self._artwork[0] != picture:
            image = NSImage.alloc().initWithData_(NSData.dataWithBytes_length_(picture, len(picture)))
            if image is None:
                return None

            made = self._artwork_class.alloc().initWithBoundsSize_requestHandler_(image.size(), lambda size: image)
            self._artwork = (picture, made)
        return self._artwork[1]

    def clear(self) -> None:
        self._info.setNowPlayingInfo_(None)
        self._info.setPlaybackState_(STATE_STOPPED)

    def close(self) -> None:
        for command, target in self._targets:
            command.removeTarget_(target)
        self._targets.clear()
        self.clear()
