#!/bin/sh
# Adds UniPlayer to your app list (phone app grid or desktop menu); no root needed. Run: sh UniPlayer/install.sh
set -e
src="$(cd "$(dirname "$0")" && pwd)"
dest="$HOME/.local/share/UniPlayer"
mkdir -p "$dest" "$HOME/.local/share/applications"
[ "$src" = "$dest" ] || cp -r "$src/." "$dest/"
chmod +x "$dest/UniPlayer"
cat > "$HOME/.local/share/applications/uniplayer.desktop" <<DESKTOP
[Desktop Entry]
Type=Application
Name=UniPlayer
Comment=Play your music and music from YouTube
Exec="$dest/UniPlayer"
Icon=$dest/uniplayer.png
Terminal=false
Categories=AudioVideo;Audio;Player;
DESKTOP
command -v vlc >/dev/null 2>&1 || echo "UniPlayer needs VLC for sound: install it first (Ubuntu, Debian, Mobian: sudo apt install vlc)."
echo "Done: UniPlayer is in your app list."
