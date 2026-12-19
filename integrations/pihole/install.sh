#!/usr/bin/env bash
# Install or update the Goldstar gate on a Pi-hole v6 host. Run as root from this directory.
set -euo pipefail
cd "$(dirname "$0")"

pihole-FTL sqlite3 /etc/pihole/gravity.db < setup.sql
if [[ -f devices.local.sql ]]; then
  pihole-FTL sqlite3 /etc/pihole/gravity.db < devices.local.sql
else
  echo "no devices.local.sql: copy devices.example.sql and add your MACs" >&2
fi
install -m 755 goldstar-gate.py /usr/local/bin/goldstar-gate
install -m 644 goldstar-gate.service goldstar-gate.timer /etc/systemd/system/
mkdir -p /etc/goldstar-gate /var/lib/goldstar-gate
[[ -f /etc/goldstar-gate/config.json ]] || echo '{}' > /etc/goldstar-gate/config.json

pihole -g                       # download the new blocklists
systemctl daemon-reload
systemctl enable --now goldstar-gate.timer
/usr/local/bin/goldstar-gate
echo "goldstar-gate installed"
