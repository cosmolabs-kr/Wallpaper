# Cosmo Media Player Pro – App Edition

A media player wallpaper for [Wallpaper Engine](https://store.steampowered.com/app/431960/Wallpaper_Engine/) with **working media buttons**.

![Preview](preview.gif)

The Workshop version of Cosmo Media Player Pro is a *web* wallpaper, and Wallpaper Engine does not let web wallpapers control playback. This edition is an *application* wallpaper, which can – but Wallpaper Engine does not allow application wallpapers on the Workshop, so it is published here instead.

## What it adds over the Workshop version

- **Play / pause, next and previous buttons** that control the current player (Apple Music, Spotify, browsers – anything that shows up in the Windows media overlay)
- **Real audio capture** from your output device: true frequency bands, plus the device name, sample rate and bit depth in the analyzer panel
- **Background picture chooser** in the settings panel (the Workshop version picks the picture in Wallpaper Engine's option list) and an **update notice** when a newer release is out

Everything else is the same as the Workshop version, feature for feature: album-color animated backgrounds in six styles, glass card with vinyl deck, analyzer panel (stereo spectrum, spectrogram, loudness, tempo), karaoke-style synced lyrics, clock, online track info, the animated character, and the settings panel on the wallpaper itself (gear button on the card; Auto / English / 한국어 / 中文).

## New in 1.3.0

- **New settings panel**, the same as in the Workshop version. It opens beside the card from the gear at the card's top right corner (the "i" button now sits to its left) and every change shows at once. Tabs: Background, Character, Player, Analyzer, Lyrics, Clock, General. Sliders have − / + buttons for fine steps; there is a reset for a single option, for a tab and for everything. Settings saved by earlier versions are kept.
- **Background styles**: Silk, Aurora, Bloom, Waves, Nebula, Gradient – with colors from the album, from nine preset palettes or from a hue you pick; pattern size and direction; brightness, saturation, contrast, vignette and film grain; particle amount and speed.
- **More settings**: glass opacity of the card, date on/off for the clock, frame rate limit, panel size.

## New in 1.2.0

- **Animated character** (*Show character*, the first option in the settings panel): an illustrated girl with cat-ear headphones listens along, in front of the album-colored silk or of your own background image. Her hair and veil move in the wind; while music plays she closes her eyes and nods to the beat; the highlights flare with every kick; a small equalizer lights up inside her headphone. Wind, nod, blinking, beat light and equalizer each have their own setting.
- **Online track info** (iTunes / Deezer): a panel beside the card with release date, genre, track number, release type, label, featured artists, ISRC, reference tempo and ReplayGain – open it with the "i" button on the card, click the card to close it. Small video thumbnails are replaced by the 1000×1000 album cover when the track is found, and the reference tempo corrects half / double-time BPM readings.
- **More settings**: analyzer layout (full / simple / spectrum only), spectrum style (bars / mirrored / wave / dots), compact player style, vinyl on/off, fixed accent color.
- The settings panel now opens on the right side of the screen.
- The theme when nothing is playing is dark by default; glass blur is off by default.
- Fixes: the analyzer panel and the lyrics hide together with the player; the cover no longer stays on the previous track when a player is slow to send the new one.

## Requirements

- Windows 10 or 11 (64-bit)
- Wallpaper Engine
- Microsoft Edge WebView2 Runtime – already part of Windows 11 and of most Windows 10 installs. If the wallpaper shows a "could not start" message, install it from <https://developer.microsoft.com/microsoft-edge/webview2/>

## Install

1. Download `CosmoMediaPlayerPro-App.zip` from the [latest release](../../releases/latest).
2. Right-click the zip → **Properties** → tick **Unblock** → OK. (Windows marks downloaded files; unblocking first avoids warnings.)
3. Extract it to a folder that will stay where it is, for example `Documents\Wallpapers\CosmoMediaPlayerPro_App`.
4. In Wallpaper Engine, click **Open Wallpaper → Open from File** (bottom left) and pick `project.json` from that folder – or simply drag `project.json` onto the Wallpaper Engine window.

To update, close the wallpaper in Wallpaper Engine, replace the folder's contents with the new release, and open it again. Your settings are kept.

## Using it

- Click the buttons on the card right on the desktop.
- The **gear** at the top right of the card opens the settings panel beside it; a click on the empty desktop closes it. Settings are saved automatically.
- The previous-track button is greyed out whenever the player itself has no previous track (for example Apple Music stations).
- The wallpaper follows Wallpaper Engine's pause rules (full-screen applications and so on).

## Good to know

This is a program, not a web page, and it does a few things you should know about before running it:

- It **watches the mouse position and left clicks** while the pointer is over the bare desktop. A wallpaper sits underneath the desktop icons and receives no mouse input from Windows, so this is the only way buttons on a wallpaper can work. Nothing is recorded or sent anywhere.
- It **listens to what your default output device is playing** (loopback capture) to draw the spectrum. The audio is analysed in memory only.
- It **starts a second copy of itself** next to the one Wallpaper Engine starts. Wallpaper Engine takes over the windows of the program it launches, which breaks the WebView2 component that draws the wallpaper; the second copy does the drawing and closes together with the wallpaper.
- Network requests, all of which can be switched off in the settings: the lyrics lookup sends the track title and artist to [lrclib.net](https://lrclib.net) (**Karaoke lyrics**); online track info sends them to iTunes and Deezer (**Online track info**); the update notice asks github.com for the latest release number (**Check for updates**). Nothing else is sent.

Some antivirus products are suspicious of unsigned programs that do the first and third of these. The full source is in this repository if you prefer to check or build it yourself.

## Build from source

Requires the .NET SDK (any recent version; the project targets .NET Framework 4.8).

```
dotnet build src -c Release
```

Then put together the wallpaper folder: the contents of `src\bin\Release\net48`, the `web` folder, `project.json` and `preview.gif`.

## Standalone mode on multiple monitors

When launched directly, `CosmoPlayer.exe` fills the primary screen. To show one
continuous scene across all displays, set Windows to **Extend** (Win + P), create
a shortcut to the executable and append ` --span` after the closing quote in
**Properties → Target**. In span mode, right-click Cosmo in the Windows
notification area and choose **Exit Cosmo** to close it.

The player, analyzer, settings, lyrics and clock use the primary display by
default. Choose **Settings → Player → Display** to move them together.
Player position and size are relative to that screen and saved separately
for each display. The choice is remembered by
Windows display name and falls back to the primary if unavailable.
In span mode Cosmo attaches beneath Explorer's desktop icons. Icons take
priority over player controls. If Explorer restarts, relaunch Cosmo.
The desktop host is undocumented and may differ between Windows builds.
If no suitable host is found, Cosmo exits instead of covering the icons.

The scene covers the rectangle enclosing the displays, including monitors left
of or above the primary one. Gaps and uneven edges can hide parts of the scene.
Changing the display layout resizes the window. `--window` takes precedence.
Launching without `--span` still opens a regular foreground window.
When hosted, Wallpaper Engine controls the layout and playback rules.

In span mode, right-click the notification icon to set separate rules for
maximized and full-screen windows by monitor. By default, a maximized
window freezes only its display. The shared browser stays active while any
screen is running, with the background shader clipped to those screens.
Recognized full-screen browsers and video players pause only their own monitor.
This separate tray rule matches executable names, including Edge-hosted web
apps, and also applies to browser games and F11. No titles or URLs are read.
Other full-screen windows (including borderless games) stop the entire panorama,
releasing WebView2 and audio capture. Small still images cover the reload
and fade away on resume. If launched already stopped, there is no snapshot.
Either rule can also pause all displays or keep running. Returning to the desktop
automatically restores the scene. Brief focus changes are ignored.
Rules are saved in `%LOCALAPPDATA%\CosmoPlayer\user\span-playback.txt`.
These rules do not pause music in external players.

## Troubleshooting

- **Black screen with a "could not start" message** – install the WebView2 Runtime (see Requirements).
- **Nothing happens / wallpaper does not appear** – Wallpaper Engine may be paused because another window is in front; show the desktop. A log is written to `%TEMP%\CosmoPlayer.log`.
- **Buttons do not react** – another window or a desktop icon is covering them, or the player does not support that command.

## Character illustration

The character is based on an AI-generated image by **FireDextro**, published on [Civitai](https://civitai.com). For this wallpaper Cosmo Labs extended it on the left, cut it out of its background, retouched it and animated it (wind, nod, blink, lighting).

- The illustration is **not covered by the terms of this repository's source code**. It is used here non-commercially; if you reuse this project, do not use the illustration commercially.
- It depicts Mori Calliope of hololive. hololive and its characters belong to COVER Corp.; this is an unofficial fan work, not affiliated with or endorsed by COVER Corp.
- The extension and the closed-eye frame were generated with the public models the original was made with (JANKU v6.9 and LoRAs, among them *Monster Phantasy*).

## Third-party components

- [NAudio](https://github.com/naudio/NAudio) – MIT License
- [Microsoft Edge WebView2](https://developer.microsoft.com/microsoft-edge/webview2/) – Microsoft Software License
- Lyrics by [LRCLIB](https://lrclib.net)
- Track information from the iTunes Search API and the Deezer API
