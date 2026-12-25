#!/usr/bin/env bash
# Adds the service that runs other people's MT5 demo accounts to a server made with install.sh. Safe to run again.
set -euo pipefail
me=$(id -un)
[ "$me" != root ] || { echo "run as your login user, not root"; exit 1; }
sudo tee /etc/systemd/system/desk-users.service >/dev/null <<UNIT
[Unit]
Description=Day Trading Desk (users)
After=network-online.target
Wants=network-online.target

[Service]
User=$me
WorkingDirectory=$HOME/desk
Environment=HOME=$HOME
Environment=PATH=/opt/wine-devel/bin:/usr/local/bin:/usr/bin:/bin
ExecStart=/bin/bash $HOME/desk/deploy/sprite/run-users.sh
Restart=always
RestartSec=10
# Their terminals give way to the owner's desk when the server is short of memory or time.
OOMScoreAdjust=500
CPUWeight=50

[Install]
WantedBy=multi-user.target
UNIT
sudo systemctl daemon-reload
sudo systemctl enable -q desk-users
sudo systemctl restart desk-users
free_mb=$(awk '/MemAvailable/ {print int($2 / 1024)}' /proc/meminfo)
free_gb=$(df --output=avail -BG "$HOME" | tail -1 | tr -dc 0-9)
# Each terminal needs roughly 900 MB of memory and 4 GB of disk; the smaller one decides.
by_mem=$((free_mb / 900)) by_disk=$((free_gb / 4))
echo "The users service is running. Free now: ${free_mb} MB memory, ${free_gb} GB disk."
echo "Room for about $((by_mem < by_disk ? by_mem : by_disk)) more MT5 accounts on this server."
