# Cosmo Media Player Pro – App Edition

A media player wallpaper for Windows with **working media buttons**.

**It runs on its own. Wallpaper Engine is not needed.** Start `CosmoPlayer.exe` and it becomes your desktop wallpaper, beneath the desktop icons.

![Preview](preview.gif)

> **Why it no longer runs inside Wallpaper Engine**
> Wallpaper Engine 2.8.52 (December 2026) stopped running application wallpapers altogether – also local ones opened from a file. Earlier versions of this program (up to 1.3.0) were opened in Wallpaper Engine and do nothing there any more. From 1.4.0 the program puts itself on the desktop instead.

## What it is

- **Play / pause, next and previous buttons** that control the current player (Apple Music, Spotify, browsers – anything that shows up in the Windows media overlay)
- **Real audio capture** from your output device: true frequency bands, plus the device name, sample rate and bit depth in the analyzer panel
- Album-color animated backgrounds in six styles, glass card with vinyl deck, analyzer panel (stereo spectrum, spectrogram, loudness, tempo), karaoke-style synced lyrics, clock, online track info and an animated character
- **Settings panel on the wallpaper itself** (gear at the top right of the card; Auto / English / Русский / 한국어 / 中文), with a chooser for your own background picture

The web edition of the same wallpaper (no media buttons) is on the Steam Workshop and runs inside Wallpaper Engine: <https://steamcommunity.com/sharedfiles/filedetails/?id=3839614863>

## New in 1.4.10

- **Russian for the notification-area menu.** The Cosmo icon's right-click menu (pause rules, Start with Windows, Exit) and the first-run notice are now in Russian too, and the Russian wording of the settings and lyrics is refined. Translated by [AMGewka](https://github.com/AMGewka).

## New in 1.4.9

- **Full lyrics panel.** When synced lyrics are found, a lyrics button (≡) appears on the card next to the *i*. It opens the whole song beside the card; the line being sung lights up. Scroll with the mouse wheel or the scrollbar; *Follow* keeps the current line in view.

## New in 1.4.6

- **Lyrics position X.** Settings → Lyrics → *Position X* moves the lyrics left or right.

## New in 1.4.5

- **No background (widget).** Settings → Background → *No background (widget)*: only the player, analyzer, lyrics and clock are shown, over whatever is beneath (your desktop picture or a Wallpaper Engine wallpaper).

## New in 1.4.4

- **Russian.** The player and the settings panel are available in Russian (Settings → General → *Language*, or automatically on a Russian Windows). Translation by **[AMGewka](https://github.com/AMGewka)** ([pull request 3](https://github.com/cosmolabs-kr/Wallpaper/pull/3)). Thank you!

## New in 1.4.3

- Fixed: on some graphics cards a thin vertical line could still show along the character picture's left edge.

## New in 1.4.2

- **Automatic updates.** When a newer release is out, the program downloads it, checks it, replaces its own files and restarts - a few seconds, settings kept. Settings → General → *Updates* switches between *Automatic*, *Notify* (a dot on the gear and a button in the settings panel, as before) and *Off*.

## New in 1.4.1

- The program has its own icon (the CosmoLoop symbol): on the executable and in the notification area.

## New in 1.4.0

- **Stand-alone desktop wallpaper.** Starting the program puts it beneath the desktop icons; no Wallpaper Engine. An icon in the notification area holds its menu.
- **Choice of display** (Settings → General, when more than one is connected): which display it is on, and whether it covers *this display only* (the default) or *all displays* as one continuous scene with the player, clock and lyrics on the chosen one. Player size and position are kept per display.
- **Pause rules** per display, in the notification area menu: what happens while a window is maximized or full screen there (keep running, pause, pause all, stop all).
- **Start with Windows**, in the same menu.
- Desktop icons take priority: a click on an icon goes to the icon, also where it overlaps a player button.
- The character no longer changes the background color: with her on, the background is what it is without her.
- Fixed: a thin vertical line along the character picture's left edge on some graphics cards.

The stand-alone desktop mode, the display handling and the pause rules were contributed by **[Muczak](https://github.com/Muczak)** ([pull request 1](https://github.com/cosmolabs-kr/Wallpaper/pull/1)). Thank you!

<details>
<summary>Earlier versions</summary>

**1.3.0** – New tabbed settings panel beside the card (Background, Character, Player, Analyzer, Lyrics, Clock, General) with − / + buttons and resets; background styles Silk, Aurora, Bloom, Waves, Nebula, Gradient; color palettes and hue; brightness, saturation, contrast, vignette, film grain; particle amount and speed; glass opacity, clock date on/off, frame rate limit, panel size.

**1.2.0** – Animated character (wind, nod to the beat, blink, beat light, headphone equalizer); online track info panel and HD covers (iTunes / Deezer); analyzer layouts, spectrum styles, compact player, fixed accent color.

**1.1.x** – Background image, clock options, new analyzer readouts, update notice.

</details>

## Requirements

- Windows 10 or 11 (64-bit). Tested on Windows 11; the way it attaches to the desktop depends on Windows Explorer and may behave differently on other builds.
- Microsoft Edge WebView2 Runtime – already part of Windows 11 and of most Windows 10 installs. If the program shows a "could not start" message, install it from <https://developer.microsoft.com/microsoft-edge/webview2/>

## Install and start

1. Download `CosmoMediaPlayerPro-App.zip` from the [latest release](../../releases/latest).
2. Right-click the zip → **Properties** → tick **Unblock** → OK. (Windows marks downloaded files; unblocking first avoids warnings.)
3. Extract it to a folder that will stay where it is, for example `Documents\CosmoMediaPlayerPro_App`.
4. Run **`CosmoPlayer.exe`**. Nothing opens: the desktop wallpaper changes, and a Cosmo icon appears in the notification area (it may be behind the **^** arrow).

To have it start with Windows, right-click that icon and tick **Start with Windows**.

**Update:** from 1.4.2 the program updates itself (see *Updates* in Settings → General). To do it by hand: right-click the icon → **Exit Cosmo**, replace the folder's contents with the new release, start it again. Your settings are kept either way.

**Remove:** untick **Start with Windows**, exit, delete the folder. Settings are in `%LOCALAPPDATA%\CosmoPlayer`; delete that too if you want nothing left.

## Using it

- Click the buttons on the card right on the desktop. The **gear** at the top right of the card opens the settings panel beside it; a click on the empty desktop closes it. Settings are saved automatically.
- The previous-track button is greyed out whenever the player itself has no previous track (for example Apple Music stations).
- **Notification area icon** (right-click):
  - *Maximized window*, *Full screen · games and other apps*, *Full screen · browsers and video* – for each display, what the wallpaper does while such a window is on it: keep running, pause (a still picture), pause all displays, or stop all (the browser component and audio capture are released until you return to the desktop). By default a maximized window or a full-screen browser pauses its own display, and a full-screen game stops everything.
  - *Start with Windows*
  - *Exit Cosmo*
- **Several displays:** Settings → General → *Display* picks the display; *Wallpaper on* picks between this display only and all displays as one scene.
- If Windows Explorer restarts, start Cosmo again.

Start options, for a shortcut's *Target* after the closing quote: `--fullscreen` (a borderless window in front on the primary display, as before 1.4.0), `--window` (an ordinary 1280×720 window).

## Good to know

This is a program, not a web page, and it does a few things you should know about before running it:

- It **attaches its window beneath the desktop icons**. Windows has no documented way to do that; it uses the same Explorer layout that wallpaper programs rely on. If it cannot attach, it says so and exits instead of covering your icons.
- It **watches the mouse position and left clicks** while the pointer is over the bare desktop, and asks Explorer whether a click landed on an icon. A wallpaper sits underneath the icons and receives no mouse input from Windows, so this is the only way buttons on a wallpaper can work. Nothing is recorded or sent anywhere.
- It **listens to what your default output device is playing** (loopback capture) to draw the spectrum. The audio is analysed in memory only.
- For the pause rules it looks at **which windows are maximized or full screen and the name of the program they belong to** (to tell browsers and video players from games). No window titles or addresses are read.
- *Start with Windows* adds one entry for the current user (`HKCU\Software\Microsoft\Windows\CurrentVersion\Run`); unticking it removes the entry.
- With *Updates* set to *Automatic* (the default) it **downloads and installs new versions by itself**: only the file `CosmoMediaPlayerPro-App.zip` of the latest release of this repository, over HTTPS, accepted only if it matches the SHA-256 checksum GitHub reports for it and contains a newer version of this program. The files are exchanged in the program's own folder (nothing is installed elsewhere, no administrator rights), and if anything fails the previous files are put back. Set *Updates* to *Notify* or *Off* if you would rather decide yourself. If the folder cannot be written to, it falls back to the notice.
- Network requests, all of which can be switched off in the settings: the lyrics lookup sends the track title and artist to [lrclib.net](https://lrclib.net) (**Karaoke lyrics**); online track info sends them to iTunes and Deezer (**Online track info**); the update check asks github.com for the latest release, and an automatic update downloads it from there (**Updates**). Nothing else is sent.

Some antivirus products are suspicious of unsigned programs that do the first two of these. The full source is in this repository if you prefer to check or build it yourself.

## Build from source

Requires the .NET SDK (any recent version; the project targets .NET Framework 4.8).

```
dotnet build src -c Release
```

Then put together the program folder: the contents of `src\bin\Release\net48` and the `web` folder.

## Troubleshooting

- **"Could not attach Cosmo behind the desktop icons"** – Explorer was not ready or has a layout the program does not know. Start it again once the desktop is fully loaded.
- **Black screen with a "could not start" message** – install the WebView2 Runtime (see Requirements).
- **The wallpaper is a still picture** – a pause rule is active for that display (a maximized or full-screen window is on it). Change the rule in the notification area menu, or restore the window.
- **Buttons do not react** – another window or a desktop icon is covering them, or the player does not support that command.
- A log is written to `%TEMP%\CosmoPlayer.log`.

## Character illustration

The character is based on an AI-generated image by **FireDextro**, published on [Civitai](https://civitai.com). For this wallpaper CosmoLoop extended it on the left, cut it out of its background, retouched it and animated it (wind, nod, blink, lighting).

- The illustration is **not covered by the terms of this repository's source code**. It is used here non-commercially; if you reuse this project, do not use the illustration commercially.
- It depicts Mori Calliope of hololive. hololive and its characters belong to COVER Corp.; this is an unofficial fan work, not affiliated with or endorsed by COVER Corp.
- The extension and the closed-eye frame were generated with the public models the original was made with (JANKU v6.9 and LoRAs, among them *Monster Phantasy*).

## Third-party components

- [NAudio](https://github.com/naudio/NAudio) – MIT License
- [Microsoft Edge WebView2](https://developer.microsoft.com/microsoft-edge/webview2/) – Microsoft Software License
- Lyrics by [LRCLIB](https://lrclib.net)
- Track information from the iTunes Search API and the Deezer API
