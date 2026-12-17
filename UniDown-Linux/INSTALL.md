## UniDown for Linux

Works on any 64-bit Linux desktop (Ubuntu, Debian, Fedora, Arch, Mint, ...). No .NET install needed: the download carries everything it runs on.

1. Download the file for your computer from the list below: `linux-x64` for a normal PC or laptop, `linux-arm64` for a Raspberry Pi 4/5 or another 64-bit ARM machine. Not sure? Run `uname -m`: `x86_64` means x64, `aarch64` means arm64.
2. Unpack it and add UniDown to your app list (no root needed):
   ```
   tar -xzf UniDown-*-linux-x64.tar.gz
   sh UniDown/install.sh
   ```
   This copies UniDown to `~/.local/share/UniDown` and adds it to your app menu. You can delete the unpacked folder afterwards.
3. Recommended: install ffmpeg from your distribution (`sudo apt install ffmpeg`, `sudo dnf install ffmpeg` or `sudo pacman -S ffmpeg`). Without it, UniDown downloads its own copy the first time you save audio.
4. Open UniDown from the app menu. On first launch it downloads yt-dlp (about 40 MB) and keeps it updated by itself.

Files go to your Desktop by default; change it with **Save folder**. Settings and history live in `~/.config/UniDown`.

To uninstall: `rm -rf ~/.local/share/UniDown ~/.local/share/applications/unidown.desktop ~/.config/UniDown`

Check your download against the SHA-256 below (`sha256sum UniDown-*.tar.gz`).
