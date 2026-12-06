# Getting started

This page walks through opening a game and replacing one of its sounds. Keys are written as on Windows and Linux.
On macOS ⌘ replaces Ctrl.

## 1. Open a game

Pysar starts on its start page.

- **Open...** (Ctrl+O) takes an archive, a ROM or one sound file.
- **Open folder...** (Ctrl+Shift+O) takes an `AudioRes` or `romfs` folder, or a whole extracted game.
- Files dropped anywhere on the window open too.

Each archive opens in a tab of its own. A DS ROM opens every sound archive inside it. The start page lists the
archives you opened before.
**Restore previous session** reopens the tabs of the last run.

## 2. Find a sound

The sound list shows each sound's ID and name, its tracks and its type.

- ↑ ↓ move through the list and Space plays the selected sound.
- ← → seek by 5 seconds. Shift+← → seek by 1 second.
- A turns on autoplay. It plays each sound as you select it.

Ctrl+F, Ctrl+K or `/` jumps to the search in the title bar. Words find sound names and IDs. A key and a colon filter
the list, like `player:PL_BGM` or `is:loops`. Each filter becomes a chip in the field. Enter or Esc goes back to the
list.

## 3. Details

Enter opens Details for the selected sound. Ctrl+I shows or hides it. Details shows the sound's file and settings.
You change them there.

## 4. Replace it

Drop a WAV file on a sound's row to replace its audio. A sequence takes a MIDI file instead. **Replace audio...**
(Ctrl+R) does the same with a file dialog. The sheet compares the current audio with the new one before anything
changes. Replacing keeps the sound's name and ID, so the game still finds it.

## 5. Save

Ctrl+S saves the archive. For a DS game it saves into the ROM. Ctrl+Z undoes the last change.

## Commands

Ctrl+Shift+P opens the command list in the search. Typing `>` first does the same. Type a few letters of a command
and press Enter to run it. Each command shows its shortcut.

## Next

- [Keyboard shortcuts](reference/keyboard-shortcuts.md)
- [WIP](wip.md)
