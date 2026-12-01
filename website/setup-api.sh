#!/usr/bin/env bash
# Run inside the Ubuntu VM (after setup-vm.sh):
#   wget -qO- http://10.0.2.2:8000/setup-api.sh | sudo bash
# Installs the likes/feedback backend, wires it into nginx and prints your private inbox link.
set -euo pipefail

HOST="http://10.0.2.2:8000"
APP="/opt/unidown-api"
ENVF="/etc/unidown-api.env"

apt-get install -y python3

mkdir -p "$APP"
wget -q -O "$APP/server.py" "$HOST/api/server.py"
wget -q -O /var/www/unidown/index.html "$HOST/index.html"

# Keep the same admin token on re-runs.
if [ ! -f "$ENVF" ]; then
  umask 077
  printf 'UNIDOWN_ADMIN_TOKEN=%s\nUNIDOWN_DB=/var/lib/unidown/data.db\n' "$(head -c 24 /dev/urandom | base64 | tr -dc 'A-Za-z0-9' | head -c 32)" > "$ENVF"
fi

useradd --system --no-create-home --shell /usr/sbin/nologin unidownapi 2>/dev/null || true
mkdir -p /var/lib/unidown
chown unidownapi: /var/lib/unidown

cat > /etc/systemd/system/unidown-api.service <<UNIT
[Unit]
Description=UniDown site API (likes + feedback)
After=network.target

[Service]
User=unidownapi
EnvironmentFile=$ENVF
ExecStart=/usr/bin/python3 $APP/server.py
Restart=always
NoNewPrivileges=true
ProtectSystem=strict
ReadWritePaths=/var/lib/unidown
PrivateTmp=true

[Install]
WantedBy=multi-user.target
UNIT

# nginx: proxy /api/ to the backend (added once, inside the server block)
if ! grep -q "location /api/" /etc/nginx/sites-available/unidown; then
  sed -i '/location \/ { try_files/i \    location /api/ {\n        proxy_pass http://127.0.0.1:5000;\n        proxy_set_header Host $host;\n        proxy_set_header X-Forwarded-Proto $scheme;\n        client_max_body_size 8k;\n        limit_req zone=unidown_api burst=10 nodelay;\n    }\n' /etc/nginx/sites-available/unidown
fi
# global request-rate zone lives in the http context
cat > /etc/nginx/conf.d/unidown-limit.conf <<'CONF'
limit_req_zone $server_name zone=unidown_api:1m rate=20r/s;
CONF

systemctl daemon-reload
systemctl enable --now unidown-api
systemctl restart unidown-api
nginx -t
systemctl reload nginx

sleep 1
TOKEN=$(grep ADMIN_TOKEN "$ENVF" | cut -d= -f2)
echo
echo "API check: $(curl -s http://127.0.0.1/api/stats)"
echo
echo "Your PRIVATE feedback inbox (do not share):"
echo "  /api/admin?key=$TOKEN"
echo "  e.g. http://localhost/api/admin?key=$TOKEN"
