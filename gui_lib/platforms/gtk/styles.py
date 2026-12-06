import gi

gi.require_version("Gtk", "3.0")
gi.require_version("Gdk", "3.0")
from gi.repository import Gdk, Gtk

# Themes give title bars a minimum height. The empty one has to have none.
TITLE_BAR_CLASS = "gui-lib-titlebar"
TITLE_BAR_CSS = f".{TITLE_BAR_CLASS} {{ min-height: 0; padding: 0; margin: 0; border: none; }}".encode()

SEE_THROUGH_CLASS = "gui-lib-see-through"
SEE_THROUGH_CSS = f".{SEE_THROUGH_CLASS} {{ background-color: transparent; background-image: none; }}".encode()

# Without a compositor, GTK draws a solid frame instead of a shadow. This
# happens on X11 with window managers such as i3 and Openbox.
#
# Ubuntu's Yaru keeps that frame white even in dark mode, so it gets the
# window's own background. The frame is drawn by the window's decoration
# node. That's the node the rule has to name.
SOLID_FRAME_CSS = (
    "window.solid-csd, window.solid-csd decoration "
    "{{ background-color: {color}; border-color: {color}; box-shadow: none; }}"
)

# pywebview paints every window's background with one rule for the whole
# screen. So the last window's color would win. Each window gets its own
# rule instead, and set_background_color() changes that rule.
WINDOW_CSS = "window {{ background-color: {color}; }}"

_css_installed = False


def css_color(color: int) -> str:
    """Return 0xRRGGBB as a CSS color, like "#1a1b1e"."""
    return f"#{color:06x}"


def install_css() -> None:
    """Add the title bar and backdrop rules to the screen, once."""
    global _css_installed
    if _css_installed:
        return

    screen = Gdk.Screen.get_default()
    if screen is None:
        return

    for css, priority in (
        (TITLE_BAR_CSS, Gtk.STYLE_PROVIDER_PRIORITY_APPLICATION),
        (SEE_THROUGH_CSS, Gtk.STYLE_PROVIDER_PRIORITY_USER),
    ):
        provider = Gtk.CssProvider()
        provider.load_from_data(css)
        Gtk.StyleContext.add_provider_for_screen(screen, provider, priority)

    _css_installed = True
