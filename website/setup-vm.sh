#!/usr/bin/env bash
# Run inside the Ubuntu VM:  wget -qO- http://10.0.2.2:8000/setup-vm.sh | sudo bash
# Installs nginx, pulls the UniDown site from the Windows host and serves it on port 80.
set -euo pipefail

HOST="http://10.0.2.2:8000"
ROOT="/var/www/unidown"

apt-get update -y
apt-get install -y nginx

mkdir -p "$ROOT"
for f in index.html logo.png UniDown-Setup.exe; do
  echo "Fetching $f ..."
  wget -q --show-progress -O "$ROOT/$f" "$HOST/$f"
done
chown -R www-data:www-data "$ROOT"

cat > /etc/nginx/sites-available/unidown <<'CONF'
server {
    listen 80 default_server;
    listen [::]:80 default_server;
    root /var/www/unidown;
    index index.html;
    server_name _;

    location / { try_files $uri $uri/ =404; }

    location = /UniDown-Setup.exe {
        add_header Content-Disposition 'attachment; filename="UniDown-Setup.exe"';
    }

    gzip on;
    gzip_types text/css application/javascript image/svg+xml;
}
CONF

rm -f /etc/nginx/sites-enabled/default
ln -sf /etc/nginx/sites-available/unidown /etc/nginx/sites-enabled/unidown
nginx -t
systemctl enable --now nginx
systemctl reload nginx

echo
echo "Done. Inside the VM open http://localhost  - from Windows open http://localhost"
