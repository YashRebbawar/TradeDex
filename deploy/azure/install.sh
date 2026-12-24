#!/usr/bin/env bash
# Installs the whole desk on one Ubuntu 24.04 x64 server (an Azure VM, or any like it): the web app behind HTTPS,
# the worker, and MetaTrader 5 with the desk's bridge under Wine. Run as the login user (it uses sudo), from the
# repository checkout at ~/desk:
#   bash deploy/azure/install.sh tradingdesk-yash.centralindia.cloudapp.azure.com
# Safe to run again: each step skips what is already done. It ends by printing the one-time setup code for the form.
set -euo pipefail
domain=${1:?usage: install.sh YOUR-DOMAIN (the VM DNS name)}
supabase_url=${SUPABASE_URL:-https://pihhqlxwnryypikvngyu.supabase.co}
# The anon key is public by design: it ships in the browser bundle, and row-level security guards the data.
supabase_anon=${SUPABASE_ANON_KEY:-eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InBpaGhxbHh3bnJ5eXBpa3ZuZ3l1Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTc1Njc5NTEsImV4cCI6MjExMzE0Mzk1MX0.A0wBWL4Y8GrBOgrmfWUOZc0TdvLFAk2rbu2GKFP4cOY}
me=$(id -un)
[ "$me" != root ] || { echo "run as your login user, not root"; exit 1; }
[ "$(dpkg --print-architecture)" = amd64 ] || { echo "needs an x64 (amd64) server: MT5 does not run on ARM"; exit 1; }
cd "$HOME/desk"
step() { printf '\n== %s\n' "$*"; }

step "swap (the build and MT5 need more than 4 GB at times)"
if ! swapon --show | grep -q /swapfile; then
  sudo fallocate -l 4G /swapfile && sudo chmod 600 /swapfile && sudo mkswap /swapfile >/dev/null && sudo swapon /swapfile
  grep -q '^/swapfile' /etc/fstab || echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab >/dev/null
fi

step "system packages"
sudo dpkg --add-architecture i386
sudo apt-get update -qq
sudo DEBIAN_FRONTEND=noninteractive apt-get install -y -qq git curl ca-certificates gnupg unzip python3-venv python3-pip \
  xvfb cabextract caddy >/dev/null

step "Node.js 22"
if ! node -v 2>/dev/null | grep -q '^v2[2-9]'; then
  curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash - >/dev/null
  sudo apt-get install -y -qq nodejs >/dev/null
fi
node -v

step "Wine (WineHQ devel: older Wine trips MT5's 'debugger found' check)"
if ! [ -x /opt/wine-devel/bin/wine ]; then
  sudo mkdir -pm755 /etc/apt/keyrings
  sudo curl -fsSLo /etc/apt/keyrings/winehq-archive.key https://dl.winehq.org/wine-builds/winehq.key
  . /etc/os-release
  sudo curl -fsSLo "/etc/apt/sources.list.d/winehq-$VERSION_CODENAME.sources" \
    "https://dl.winehq.org/wine-builds/ubuntu/dists/$VERSION_CODENAME/winehq-$VERSION_CODENAME.sources"
  sudo apt-get update -qq
  sudo DEBIAN_FRONTEND=noninteractive apt-get install -y -qq --install-recommends winehq-devel >/dev/null
fi
export PATH=/opt/wine-devel/bin:$PATH WINEPREFIX=$HOME/.mt5 WINEARCH=win64 WINEDEBUG=-all
wine --version

step "MT5 and Windows Python in the Wine prefix"
dl=$(mktemp -d)
# One virtual screen for the whole step: a screen per command (xvfb-run) vanishes under Wine's background
# processes and leaves `wineserver -w` waiting for ever.
Xvfb :71 -screen 0 1024x768x24 -nolisten tcp >/dev/null 2>&1 & xvfb=$!
trap 'wineserver -k 2>/dev/null; kill $xvfb 2>/dev/null' EXIT
export DISPLAY=:71
sleep 2
run_x() { "$@"; }
WINEDLLOVERRIDES="mscoree,mshtml=" timeout 300 wineboot -u || true  # quick when the prefix is already made
timeout 120 wineserver -w || wineserver -k || true
py="$WINEPREFIX/drive_c/Python311"
if ! [ -f "$py/python.exe" ]; then
  # The embeddable zip: the Windows installer crashes under Wine.
  curl -fsSLo "$dl/py.zip" https://www.python.org/ftp/python/3.11.9/python-3.11.9-embed-amd64.zip
  mkdir -p "$py" && unzip -q -o "$dl/py.zip" -d "$py"
  printf 'python311.zip\r\n.\r\nLib\\site-packages\r\nimport site\r\n' > "$py/python311._pth"
  curl -fsSLo "$py/get-pip.py" https://bootstrap.pypa.io/get-pip.py
  run_x wine 'C:\Python311\python.exe' 'C:\Python311\get-pip.py' --no-warn-script-location -q
fi
# numpy 2 calls a C runtime function Wine lacks.
run_x wine 'C:\Python311\python.exe' -m pip install -q --no-warn-script-location numpy==1.26.4 MetaTrader5
if ! ls -d "$WINEPREFIX/drive_c/Program Files/MetaTrader 5 "* >/dev/null 2>&1; then
  # Exness's own build knows Exness's servers; the service uses it when present.
  curl -fsSLo "$dl/exness5setup.exe" https://download.mql5.com/cdn/web/exness.technologies.ltd/mt5/exness5setup.exe
  run_x timeout 900 wine "$dl/exness5setup.exe" /auto || true
  wineserver -k || true
fi
ls -d "$WINEPREFIX/drive_c/Program Files/MetaTrader 5"* || echo "WARNING: no MT5 terminal installed; MT5 demo trading will not start"
rm -rf "$dl"
wineserver -k 2>/dev/null || true
kill $xvfb 2>/dev/null || true
trap - EXIT

step "the web app and the worker (bootstrap)"
bash deploy/sprite/bootstrap.sh "$supabase_url" "$supabase_anon" "https://$domain"

step "services"
for svc in web worker mt5; do
  sudo tee "/etc/systemd/system/desk-$svc.service" >/dev/null <<UNIT
[Unit]
Description=Day Trading Desk ($svc)
After=network-online.target
Wants=network-online.target

[Service]
User=$me
WorkingDirectory=$HOME/desk
Environment=HOME=$HOME
Environment=PATH=/opt/wine-devel/bin:/usr/local/bin:/usr/bin:/bin
ExecStart=/bin/bash $HOME/desk/deploy/sprite/run-$svc.sh
Restart=always
RestartSec=10

[Install]
WantedBy=multi-user.target
UNIT
done
sudo systemctl daemon-reload
sudo systemctl enable -q desk-web desk-worker desk-mt5
sudo systemctl restart desk-web desk-worker desk-mt5

step "HTTPS (Caddy, with a free Let's Encrypt certificate for $domain)"
sudo tee /etc/caddy/Caddyfile >/dev/null <<CADDY
$domain {
	encode zstd gzip
	reverse_proxy 127.0.0.1:8080
}
CADDY
sudo systemctl reload caddy || sudo systemctl restart caddy

step "setup code"
cfg=$HOME/desk-config
if ! [ -f "$cfg/secrets.env" ] || [ -f "$cfg/add-keys" ]; then
  [ -s "$cfg/setup-code" ] || ( umask 077; head -c 9 /dev/urandom | base64 | tr -d '/+=' > "$cfg/setup-code" )
  echo "Open https://$domain and fill in the form. Setup code: $(cat "$cfg/setup-code")"
else
  rm -f "$cfg/setup-code"
  echo "Secrets already saved. The desk is at https://$domain"
fi
