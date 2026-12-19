#!/usr/bin/env bash
# The mt5 service: the MetaTrader 5 terminal and the desk's bridge, under Wine on a virtual screen.
# It waits until the MT5 demo login is saved with the setup form (MT5_LOGIN, MT5_PASSWORD, MT5_SERVER),
# and restarts when the secrets file changes.
set -uo pipefail
cfg=$HOME/desk-config
export WINEPREFIX=$HOME/.mt5 WINEDEBUG=-all WINEARCH=win64
until [ -f "$cfg/secrets.env" ] && grep -q '^MT5_LOGIN=' "$cfg/secrets.env"; do
  echo "waiting for the MT5 demo login (setup form, optional keys)"; sleep 60
done
[ -s "$cfg/mt5.token" ] || { umask 077; head -c 32 /dev/urandom | base64 | tr -d '/+=' > "$cfg/mt5.token"; }
set -a; eval "$(grep '^MT5_' "$cfg/secrets.env")"; set +a  # only the MT5 login, none of the other secrets
export MT5_BRIDGE_TOKEN_FILE="Z:${cfg//\//\\}\\mt5.token"
ws=$(command -v wineserver || echo /usr/lib/x86_64-linux-gnu/wine/wineserver)
cp "$HOME/desk/deploy/mt5/bridge.py" "$WINEPREFIX/drive_c/bridge.py"
stamp=$(stat -c %Y "$cfg/secrets.env")
xvfb-run -a -s "-screen 0 1024x768x24" wine 'C:\Python311\python.exe' 'C:\bridge.py' &
pid=$!
while kill -0 "$pid" 2>/dev/null; do
  sleep 30
  if [ "$(stat -c %Y "$cfg/secrets.env")" != "$stamp" ]; then
    echo "secrets changed: restarting MT5"; kill "$pid"; "$ws" -k; exit 0
  fi
done
"$ws" -k
exit 1
