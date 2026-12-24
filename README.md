# UniPlayer and UniDown

<p align="center"><img src="docs/planet.gif" width="180" alt="The UniPlayer logo: a planet with a ring and a music note, turning to its front"></p>

**UniPlayer** is a free, open-source music player for Android, Windows and Linux. It plays the music you have, finds more online, and has no ads and no account.

**UniDown** is a free desktop app that saves audio and video from a link. [More about UniDown](#unidown)

[![Download UniPlayer for Android](https://img.shields.io/badge/Download-UniPlayer_for_Android-7C5CFF?style=for-the-badge)](https://github.com/Giosho/UniDown/releases/download/android-v0.20.0/UniPlayer-0.20.0.apk)
[![Download UniPlayer for Windows](https://img.shields.io/badge/Download-UniPlayer_for_Windows-7C5CFF?style=for-the-badge)](https://github.com/Giosho/UniDown/releases/download/uniplayer-v0.3.3/UniPlayer-Setup.exe)
[![Download UniDown for Windows](https://img.shields.io/badge/Download-UniDown_for_Windows-1A9E4B?style=for-the-badge)](https://github.com/Giosho/UniDown/releases/latest/download/UniDown-Setup.exe)

## UniPlayer

<p align="center">
  <img src="docs/home.png" width="24%" alt="Home: your playlists, folders and the songs you played last">
  <img src="docs/playlist.png" width="24%" alt="A playlist with its songs">
  <img src="docs/playing.png" width="24%" alt="Now playing, with shuffle, repeat and lyrics">
  <img src="docs/year.png" width="24%" alt="Your year in music: your minutes, top artists and top songs">
</p>

*The phone app, with invented songs and artists.*

### What it does

On every system:

- Plays your music folders, and playlists you make yourself
- Finds songs, artists and albums online and plays them

The phone app has the most, and also:

- Keeps playing with the screen off, with lyrics, a sleep timer and a fade between songs
- Goes on with similar songs when a list ends
- Saves songs as MP3 files in your Download folder, to play without internet
- Brings in your playlists from Spotify
- Shows your year in music, counted on your phone only
- Moves your playlists to a new phone with one file, and updates itself

### Download

| For | Download |
|---|---|
| Windows 10/11 (64-bit) | [UniPlayer-Setup.exe](https://github.com/Giosho/UniDown/releases/download/uniplayer-v0.3.3/UniPlayer-Setup.exe) |
| Windows, portable: no install, unzip and run | [UniPlayer-Portable.zip](https://github.com/Giosho/UniDown/releases/download/uniplayer-v0.3.3/UniPlayer-Portable.zip) |
| Linux PCs (64-bit) | [UniPlayer-0.3.3-linux-x64.tar.gz](https://github.com/Giosho/UniDown/releases/download/uniplayer-v0.3.3/UniPlayer-0.3.3-linux-x64.tar.gz) |
| Linux phones and ARM computers (PinePhone, Librem 5, Raspberry Pi 4/5) | [UniPlayer-0.3.3-linux-arm64.tar.gz](https://github.com/Giosho/UniDown/releases/download/uniplayer-v0.3.3/UniPlayer-0.3.3-linux-arm64.tar.gz) |
| Android | [UniPlayer-0.20.0.apk](https://github.com/Giosho/UniDown/releases/download/android-v0.20.0/UniPlayer-0.20.0.apk) |


**Android:** open the file on your phone, and allow your browser to install apps when Android asks. UniPlayer is not on Google Play.

**Windows:** the installer is not code-signed, so Windows may show a blue SmartScreen warning: click **More info**, then **Run anyway**.

**Linux:** install VLC first (`sudo apt install vlc` on Ubuntu, Debian and Mobian), unpack the file, then run `sh UniPlayer/install.sh` to add UniPlayer to your app list.

Older versions: [all UniPlayer releases](https://github.com/Giosho/UniDown/releases?q=uniplayer&expanded=true).

## UniDown

A free app for Windows and Linux that saves audio and video from a link as MP3, MP4, WAV or M4A. When a site changes and downloads stop working, UniDown updates its download engine and tries other methods on its own. Website: https://unidown.pages.dev

**Windows 10/11 (64-bit):** get [UniDown-Setup.exe](https://github.com/Giosho/UniDown/releases/latest/download/UniDown-Setup.exe). The installer is small: on first launch UniDown downloads what it needs (the .NET 8 Desktop Runtime, yt-dlp, ffmpeg and aria2, about 130 MB) and keeps them updated. It is not code-signed either, so expect the same SmartScreen warning.

**Linux:** each [UniDown release](https://github.com/Giosho/UniDown/releases/latest) also has `UniDown-<version>-linux-x64.tar.gz` (PCs) and `-linux-arm64.tar.gz` (Raspberry Pi and other ARM machines). Unpack it and run `sh UniDown/install.sh` to add UniDown to your app menu; the full guide is [UniDown-Linux/INSTALL.md](UniDown-Linux/INSTALL.md). It uses your system's ffmpeg if installed (`sudo apt install ffmpeg`) and downloads yt-dlp itself.

## Use it fairly

Play and save only what you are allowed to. Copyright and the terms of the sites you use still apply. These apps are not affiliated with YouTube, Google, Spotify, Apple or Deezer.

## Found a problem?

[Open an issue](https://github.com/Giosho/UniDown/issues) and say what you did, what happened, and which system and version you have.

## Privacy

There are no accounts, ads or tracking. Your playlists, history and listening time stay on your device.

**UniPlayer** connects to these when you use the part that needs them:

| Service | For |
|---|---|
| YouTube | Searching, playing and saving online songs, and similar songs |
| Apple Music and Deezer (Deezer on the phone only) | Artists, albums and pictures |
| LRCLIB (phone) | Lyrics: it gets the song's name and artist |
| Spotify and exportify.app (phone) | Only when you bring in a Spotify playlist |
| GitHub | Phone: looking for a new version when the app opens, and downloading it on Wi-Fi. PC: downloading yt-dlp |
| GitHub or gyan.dev (PC) | Downloading ffmpeg |

**UniDown** connects to the sites of the links you paste, and to GitHub and gyan.dev to download and update yt-dlp, FFmpeg and aria2. The installer may also download the .NET 8 Desktop Runtime from Microsoft.

## Are the downloads safe?

The Windows and Linux downloads are built from this repository by the [release workflow](.github/workflows/release.yml) on GitHub, and each release lists the SHA-256 of its files, so you can check that your download is the file GitHub built. The Android app is built on the developer's own computer and signed with UniPlayer's key; Android only accepts updates signed with the same key. None of the Windows files are code-signed.

## Build

Needs the .NET 8 SDK and [Inno Setup 6](https://jrsoftware.org/isinfo.php).

```
cd UniDown
dotnet publish UniDown.csproj -c Release -r win-x64 --self-contained false -p:SlimTools=true -o bin\slim-publish
iscc UniDown-Web.iss
```

The installer is written to `UniDown/Installer-web/UniDown-Setup.exe`.

Linux (needs the .NET 10 SDK):

```
dotnet publish UniDown-Linux/UniDown-Linux.csproj -c Release -r linux-x64 --self-contained true -o out/UniDown
sh out/UniDown/install.sh
```

## Repository

- `UniDown/` – the WPF app and the Inno Setup scripts (`UniDown-Web.iss` is the small web installer, `UniDown.iss` the full offline one, which expects yt-dlp, ffmpeg and aria2c in `UniDown/Tools/`)
- `UniDown-Linux/` – the same app for Linux, with an Avalonia window; it shares the download code with `UniDown/`
- `site-cf/` – the website on Cloudflare Pages, with a D1 database for likes and feedback
- `website/` – an older self-hosted version of the site
- `UniPlayer/` – UniPlayer for Windows (WPF)
- `UniPlayer-Linux/` – UniPlayer for Linux PCs and phones (Avalonia), sharing its library, search and queue code with `UniPlayer/`
- `UniPlayer-Android/` – UniPlayer for Android (Expo / React Native)

## Credits

Both apps use [yt-dlp](https://github.com/yt-dlp/yt-dlp) and [FFmpeg](https://ffmpeg.org), and UniDown also uses [aria2](https://aria2.github.io). UniPlayer for Android has them through [youtubedl-android](https://github.com/yausername/youtubedl-android). Lyrics are from [LRCLIB](https://lrclib.net). Much of the code was written with AI help (Claude).

## License

The code in this repository is MIT, see [LICENSE](LICENSE). yt-dlp, FFmpeg, aria2 and the other parts keep their own licenses. The Android app (APK) includes youtubedl-android, which is GPL-3.0, so the APK as a whole is under the [GPL-3.0](https://www.gnu.org/licenses/gpl-3.0.html); its source is this repository and the projects linked above.
