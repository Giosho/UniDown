#!/bin/sh
# Adds UniDown to your app list; no root needed. Run from the unpacked folder: sh install.sh
set -e
src="$(cd "$(dirname "$0")" && pwd)"
dest="$HOME/.local/share/UniDown"
mkdir -p "$dest" "$HOME/.local/share/applications"
# Tools/ (yt-dlp, maybe ffmpeg) is kept across reinstalls: UniDown updates it itself.
[ "$src" = "$dest" ] || cp -r "$src/." "$dest/"
chmod +x "$dest/UniDown"
cat > "$HOME/.local/share/applications/unidown.desktop" <<DESKTOP
[Desktop Entry]
Type=Application
Name=UniDown
Comment=Save audio and video from a link as MP3, MP4, WAV or M4A
Exec="$dest/UniDown"
Icon=$dest/unidown.png
Terminal=false
Categories=Network;FileTransfer;
DESKTOP
command -v ffmpeg >/dev/null 2>&1 || echo "Tip: install ffmpeg (sudo apt install ffmpeg); otherwise UniDown downloads its own copy on first use."
echo "Done: UniDown is in your app list."
