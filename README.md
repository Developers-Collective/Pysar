<p align="center">
  <img src="resources/logo/pysar.png" alt="Pysar logo" width="160">
</p>

<h1 align="center">Pysar 2</h1>

<p align="center">
  A Nintendo sound file editor
</p>

<p align="center">
  <strong>Public beta 1</strong> |
  <a href="https://github.com/Developers-Collective/Pysar/releases">Download</a> |
  <a href="#supported-consoles-and-formats">Supported formats</a> |
  <a href="#reporting-a-problem">Report a problem</a>
</p>

Pysar 2 is the next major version of Pysar, rebuilt with a new interface and a much broader set of audio tools.

**This is a beta release.** Expect bugs and unfinished features. Keep copies of your original files and check
your edits in the game. GameCube and Switch / Switch 2 support are **preview features** still under heavy development.

![Pysar 2 showing Mario Kart Wii's sound archive and sequence details](assets/screenshots/sounds.png)

## What's new in Pysar 2

- **A rebuilt workspace**
- **Archive editing:** Create and manage sounds, banks, groups and players. Copy resources between compatible archives and undo edits.
- **Audio replacement and conversion:** Replace audio, adjust loops and change encodings. Export individual sounds or a whole archive in native or common editing formats.
- **Standalone files:** Open a stream, wave, sequence or bank without opening a full sound archive.
- **More platforms.** Work with DS, Wii, 3DS and Wii U audio, with preview support for GameCube and Switch games.

Available tools depend on the file format and the resources supplied with it. For example, a standalone sequence
needs its bank and samples for instrument playback.

![MML and the visual sequence editor in Pysar 2](assets/screenshots/sequence-editor.png)

## Supported consoles and formats

"Supported" means the format is available in this beta. It does not mean every game or format variation has been tested.

| Console / audio system    | Archive or game input                          | Status    |
|---------------------------|------------------------------------------------|-----------|
| Nintendo DS               | SDAT archives or NDS ROMs                      | Supported |
| Wii / NintendoWare        | BRSAR archives                                 | Supported |
| Nintendo 3DS              | BCSAR archives                                 | Supported |
| Wii U                     | BFSAR archives                                 | Supported |
| GameCube and Wii / JAudio | Open through the directories (i.e. `AudioRes`) | Preview   |
| Switch / NintendoWare     | BFSAR archives                                 | Preview   |
| Switch / Switch 2         | Extracted game folders, BARS, BARS.ZS and BWAV | Preview   |

These resource formats are supported inside NintendoWare and DS archives:

| Resource             | DS             | Wii             | 3DS   | Wii U / Switch |
|----------------------|----------------|-----------------|-------|----------------|
| Streams              | STRM           | BRSTM           | BCSTM | BFSTM          |
| Sequences            | SSEQ, SSAR     | BRSEQ           | BCSEQ | BFSEQ          |
| Instrument banks     | SBNK           | BRBNK           | BCBNK | BFBNK          |
| Wave archives        | SWAR           | BRWAR           | BCWAR | BFWAR          |
| Individual waves     | SWAV           | BRWAV           | BCWAV | BFWAV          |
| Wave sound data      | Not used       | BRWSD           | BCWSD | BFWSD          |
| Groups               | Stored in SDAT | Stored in BRSAR | BCGRP | BFGRP          |
| Stream prefetch data | Not used       | Not used        | BCSTP | BFSTP          |

SSAR sequence archives, group files and prefetch data are handled as resources of their parent archive.
Not every resource in the table opens as a standalone document. Banks and WSD files may need their companion
wave archive beside them.

JAudio support includes BMS sequences, IBNK banks, WSYS / AW samples and AFC / AST streams. Open the complete
audio folder so Pysar can resolve their references. Creating new JAudio sounds is not available yet.

Switch support includes BWAV recordings, BARS containers and the events and mix structure. 
Editing is limited to the supported resources already present; adding new recordings is not available yet.
Standalone audio also includes WAV and supported Nintendo AAC / Opus files.

Common editing formats are available alongside the native files:

| Workflow                     | Formats                                                      |
|------------------------------|--------------------------------------------------------------|
| Import or replace audio      | WAV, FLAC, OGG, MP3 and supported native wave / stream files |
| Export audio                 | WAV and supported native wave / stream files                 |
| Import or export sequences   | MIDI and MML                                                 |
| Import or export instruments | SoundFont 2 (SF2) and DLS                                    |

Conversion choices depend on the source and destination format. Games still need their own native files.

![Instrument regions and keyboard in Pysar 2](assets/screenshots/banks.png)

## Downloading Pysar 2

Get **Pysar 2 beta 1** from the [Releases page](https://github.com/Developers-Collective/Pysar/releases).
Choose the version depending on the platform of your computer that will run Pysar:

| Desktop platform     | Download                        | Requirements                    |
|----------------------|---------------------------------|---------------------------------|
| Windows x64          | `Pysar-v2.0b1-Windows-x64.zip`  | Microsoft Edge WebView2 Runtime |
| Linux x64            | `Pysar-v2.0b1-Linux-x64.tar.gz` | GTK 3 and WebKitGTK 4.1         |
| macOS, Apple Silicon | `Pysar-v2.0b1-macOS-arm64.zip`  | macOS 14 or later               |
| macOS, Intel         | `Pysar-v2.0b1-macOS-x64.zip`    | macOS 14 or later               |

### Windows

Extract the ZIP and run the included `.exe`. Keep the other extracted files with it.
If the WebView2 Runtime is missing, install it from [Microsoft](https://developer.microsoft.com/en-us/microsoft-edge/webview2/).

The Windows beta is unsigned. If SmartScreen blocks a copy downloaded from this repository's Releases page,
choose **More info > Run anyway**.

### Linux

On Ubuntu or Debian, install the runtime libraries first:

```bash
sudo apt update
sudo apt install gir1.2-gtk-3.0 gir1.2-webkit2-4.1
```

Unpack the release into its own folder and start it:

```bash
mkdir Pysar
tar -xzf Pysar-v2.0b1-Linux-x64.tar.gz -C Pysar
./Pysar/Pysar
```

### macOS

Extract the ZIP and drag `Pysar.app` into Applications.

The beta is not signed with an Apple Developer ID or notarized. If macOS blocks it on first launch, open
**System Settings > Privacy & Security** and choose **Open Anyway** for Pysar. Then confirm **Open**.
See [Apple's instructions](https://support.apple.com/en-us/102445).

## Getting started

Open an archive, a supported game folder or one sound file. Select a sound and press Space to play it.
Open **Details** to inspect and edit it. Each archive opens in its own tab.

See [Getting started](docs/getting-started.md) and [Keyboard shortcuts](docs/reference/keyboard-shortcuts.md).
The rest of the documentation is still a work in progress.

## Reporting a problem

For bugs, crashes or unexpected behavior, use Pysar's **Help > Report a problem** feature when reporting to us:

1. Choose **Report a problem** and save the report ZIP.
2. Send it in a Discord DM to **@ogu_99** or **@nin0_**.
3. Tell us what you were doing, what you expected and what happened. Include steps to reproduce it and the files you used if possible.

The report contains logs and recent actions. Personal paths and known archive filenames are anonymized.
Pysar does not send the report automatically. Check any screenshots you attach for personal information too.

If Pysar cannot stay open long enough to make a report, DM us with the error and the steps that led to it.
Questions and feedback are welcome through the same DMs.

## Running from source

You need Git, Python 3.11-3.13, Node.js 24 and a C compiler for the backend's native extensions.
Release builds use Python 3.13. The interface is a React page hosted by Python.

Clone both repositories beside each other:

```bash
git clone https://github.com/Developers-Collective/Pysar.git
git clone https://github.com/Ogu-99/pysar_backend.git
cd Pysar
python -m venv .venv
```

Activate the environment with `.venv\Scripts\Activate.ps1` in Windows PowerShell or
`source .venv/bin/activate` on Linux and macOS.

On Linux, install the build dependencies in addition to the runtime libraries above:

```bash
sudo apt install build-essential python3-dev pkg-config libcairo2-dev libgirepository1.0-dev
```

Install the backend and Pysar, then build the page:

```bash
python -m pip install --upgrade pip
python -m pip install ../pysar_backend
python -m pip install -e .
cd pysar/ui/web
npm ci
npm run build
cd ../../..
python pysar.py
```

The backend repository must be public or accessible to your GitHub account.

## Building a release

The version lives in `pysar/_version.py`. Run the **Build / Release** GitHub Actions workflow in `build` mode
to get Windows, Linux and macOS archives without publishing them.

To publish, choose `release` and enter the version with a `v` prefix, such as `v2.0b1`. The workflow checks
that the tag matches the package version. Its backend checkout requires the backend repository to be public.

## Credits

Pysar (c) 2026 made by
[Ogu99](https://github.com/Ogu-99) and
[Nin0](https://github.com/N-I-N-0)

Huge thanks to:

- [RedStoneMatt](https://github.com/RedStoneMatt) for providing additional technical and mental (xD) help
- [0D](https://github.com/redditchung) for extensive testing and bug reporting (he was taking it apart like Lego).

## License

Pysar is licensed under the [Mozilla Public License 2.0](LICENSE).

This is an independent project and is not affiliated with or endorsed by Nintendo.

## Third-party software

Third-party notices are included in [third_party_licenses](third_party_licenses/).
