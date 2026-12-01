#!/usr/bin/env bash
# Run inside the Ubuntu VM (after setup-vm.sh / setup-api.sh):
#   wget -qO- http://10.0.2.2:8000/setup-tunnel.sh | sudo bash
# Free Cloudflare quick tunnel: gives the site a public https://*.trycloudflare.com address,
# works behind CGNAT / hotspots, needs no account, domain or open ports.
# NOTE: the address is random and changes whenever the tunnel restarts.
set -euo pipefail

apt-get update -y
apt-get install -y curl

echo "Downloading cloudflared ..."
curl -fsSL -o /tmp/cloudflared.deb \
  https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-amd64.deb
dpkg -i /tmp/cloudflared.deb
rm -f /tmp/cloudflared.deb

cat > /etc/systemd/system/unidown-tunnel.service <<'UNIT'
[Unit]
Description=UniDown public tunnel (Cloudflare quick tunnel)
After=network-online.target nginx.service
Wants=network-online.target

[Service]
ExecStart=/usr/bin/cloudflared tunnel --no-autoupdate --url http://127.0.0.1:80
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
UNIT

cat > /usr/local/bin/unidown-url <<'SH'
#!/usr/bin/env bash
journalctl -u unidown-tunnel --no-pager 2>/dev/null | grep -o 'https://[a-z0-9-]*\.trycloudflare\.com' | tail -1
SH
chmod +x /usr/local/bin/unidown-url

systemctl daemon-reload
systemctl enable unidown-tunnel
systemctl restart unidown-tunnel

echo "Waiting for the public address ..."
URL=""
for i in $(seq 1 30); do
  URL="$(/usr/local/bin/unidown-url || true)"
  [ -n "$URL" ] && break
  sleep 2
done

echo
if [ -n "$URL" ]; then
  echo "Your site is public at:  $URL"
  echo "(Show it again any time with:  unidown-url )"
else
  echo "No address yet. Check:  sudo journalctl -u unidown-tunnel -n 30"
fi
