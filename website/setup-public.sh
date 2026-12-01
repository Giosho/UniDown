#!/usr/bin/env bash
# Run inside the Ubuntu VM AFTER setup-vm.sh:
#   wget -qO- http://10.0.2.2:8000/setup-public.sh | sudo DUCK_SUB=unidown DUCK_TOKEN=xxxx EMAIL=you@example.com bash
# Keeps the DuckDNS name pointed at your home IP and gets a free HTTPS certificate.
set -euo pipefail

: "${DUCK_SUB:?set DUCK_SUB (the part before .duckdns.org)}"
: "${DUCK_TOKEN:?set DUCK_TOKEN (from duckdns.org)}"
: "${EMAIL:?set EMAIL (for certificate expiry notices)}"
DOMAIN="${DUCK_SUB}.duckdns.org"

apt-get update -y
apt-get install -y curl

# 1. DuckDNS updater: runs every 5 minutes so the name follows your home IP.
mkdir -p /opt/duckdns
cat > /opt/duckdns/update.sh <<EOF
#!/usr/bin/env bash
curl -fsS "https://www.duckdns.org/update?domains=${DUCK_SUB}&token=${DUCK_TOKEN}&ip=" -o /opt/duckdns/last.log
EOF
chmod 700 /opt/duckdns/update.sh
echo "*/5 * * * * root /opt/duckdns/update.sh" > /etc/cron.d/duckdns
/opt/duckdns/update.sh
echo "DuckDNS answered: $(cat /opt/duckdns/last.log)"   # should say OK

# 2. nginx server_name + firewall
sed -i "s/server_name _;/server_name ${DOMAIN};/" /etc/nginx/sites-available/unidown
nginx -t && systemctl reload nginx
if command -v ufw >/dev/null; then ufw allow 80/tcp; ufw allow 443/tcp; fi

# 3. HTTPS (needs ports 80/443 forwarded all the way from your router)
apt-get install -y certbot python3-certbot-nginx
certbot --nginx -d "${DOMAIN}" --non-interactive --agree-tos -m "${EMAIL}" --redirect

echo
echo "Done: https://${DOMAIN}"
