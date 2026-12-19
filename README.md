# UniDown

A free Windows app that saves audio and video from a link as MP3, MP4, WAV or M4A. When a site changes and downloads stop working, UniDown updates its download engine and tries other methods on its own.

Website: https://unidown.pages.dev

[![Download UniDown for Windows](https://img.shields.io/badge/Download-UniDown_for_Windows-7C5CFF?style=for-the-badge)](https://github.com/Giosho/UniDown/releases/latest/download/UniDown-Setup.exe)
[![Download UniPlayer for Windows](https://img.shields.io/badge/Download-UniPlayer_for_Windows-1A9E4B?style=for-the-badge)](https://github.com/Giosho/UniDown/releases/download/uniplayer-v0.3.3/UniPlayer-Setup.exe)
[![Download UniPlayer for Android](https://img.shields.io/badge/Download-UniPlayer_for_Android-1A9E4B?style=for-the-badge)](https://github.com/Giosho/UniDown/releases/download/android-v0.16.2/UniPlayer-0.16.2.apk)

## Download

Get **UniDown-Setup.exe** from the [latest release](https://github.com/Giosho/UniDown/releases/latest) or the website. Windows 10/11 (64-bit). For Linux, see below.

The installer is small. On first launch UniDown downloads what it needs (the .NET 8 Desktop Runtime, yt-dlp, ffmpeg and aria2, about 130 MB) and keeps them updated.

The installer is not code-signed yet, so Windows may show a blue SmartScreen warning: click **More info**, then **Run anyway**. You can check the file against the SHA-256 listed on the website.

### Linux

Each release also has `UniDown-<version>-linux-x64.tar.gz` (PCs) and `-linux-arm64.tar.gz` (Raspberry Pi and other ARM machines). Unpack it and run `sh UniDown/install.sh` to add UniDown to your app menu; the release notes have the full guide ([UniDown-Linux/INSTALL.md](UniDown-Linux/INSTALL.md)). It uses your system's ffmpeg if installed (`sudo apt install ffmpeg`) and downloads yt-dlp itself.

## UniPlayer

UniPlayer is a free music player from the same repository: your music folder and playlists, plus songs from YouTube that start playing in a few seconds.

| For | Download |
|---|---|
| Windows 10/11 (64-bit) | [UniPlayer-Setup.exe](https://github.com/Giosho/UniDown/releases/download/uniplayer-v0.3.3/UniPlayer-Setup.exe) |
| Windows, portable: no install, unzip and run | [UniPlayer-Portable.zip](https://github.com/Giosho/UniDown/releases/download/uniplayer-v0.3.3/UniPlayer-Portable.zip) |
| Linux PCs (64-bit) | [UniPlayer-0.3.3-linux-x64.tar.gz](https://github.com/Giosho/UniDown/releases/download/uniplayer-v0.3.3/UniPlayer-0.3.3-linux-x64.tar.gz) |
| Linux phones and ARM computers (PinePhone, Librem 5, Raspberry Pi 4/5) | [UniPlayer-0.3.3-linux-arm64.tar.gz](https://github.com/Giosho/UniDown/releases/download/uniplayer-v0.3.3/UniPlayer-0.3.3-linux-arm64.tar.gz) |
| Android | [UniPlayer-0.16.2.apk](https://github.com/Giosho/UniDown/releases/download/android-v0.16.2/UniPlayer-0.16.2.apk) |

On Linux, install VLC first (`sudo apt install vlc` on Ubuntu, Debian and Mobian), unpack the file, then run `sh UniPlayer/install.sh` to add UniPlayer to your app list. On Android, allow installing apps from your browser when asked. The Windows installer is not code-signed yet either, so expect the same SmartScreen warning as UniDown's. Older versions: [all UniPlayer releases](https://github.com/Giosho/UniDown/releases?q=uniplayer&expanded=true).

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

## Code signing policy

Releases are not code-signed, so Windows shows a SmartScreen warning when you run an installer. Every installer and download is built from this repository by the [release workflow](.github/workflows/release.yml) on GitHub, and each release lists the SHA-256 of its files, so you can check that your download is the file GitHub built.

### Privacy

This program will not transfer any information to other networked systems unless specifically requested by the user or the person installing or operating it. The only connections it makes are the ones needed to work: downloading the links you paste, and downloading and updating yt-dlp, FFmpeg and aria2 from GitHub and gyan.dev. The installer may also download the .NET 8 Desktop Runtime from Microsoft.

## Credits

UniDown uses [yt-dlp](https://github.com/yt-dlp/yt-dlp), [FFmpeg](https://ffmpeg.org) and [aria2](https://aria2.github.io), downloaded at first launch from their GitHub releases (FFmpeg from the [gyan.dev](https://www.gyan.dev/ffmpeg/builds/) Windows builds). Not affiliated with YouTube or Google.

## License

MIT, see [LICENSE](LICENSE). yt-dlp, FFmpeg and aria2 keep their own licenses.
