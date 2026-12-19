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
ws=$(command -v wineserver || echo /opt/wine-devel/bin/wineserver)
cp "$HOME/desk/deploy/mt5/bridge.py" "$WINEPREFIX/drive_c/bridge.py"
stamp=$(stat -c %Y "$cfg/secrets.env")
"$ws" -k 2>/dev/null; sleep 1
# One virtual screen for the terminal and the bridge.
display=:70
Xvfb $display -screen 0 1024x768x24 -nolisten tcp & xpid=$!
export DISPLAY=$display
sleep 2
# The terminal logs in by itself from a start-up file (readable only by this user, removed once it is running):
# the Python link only answers once the terminal is logged in, so it cannot pass the login itself.
# [Experts] turns on Algo Trading, without which MT5 refuses orders sent from Python.
ini="$WINEPREFIX/drive_c/mt5start.ini"
( umask 077; printf '[Common]\r\nLogin=%s\r\nPassword=%s\r\nServer=%s\r\nKeepPrivate=1\r\nNewsEnable=0\r\n[Experts]\r\nEnabled=1\r\nAllowLiveTrading=1\r\nAllowDllImport=0\r\n' \
  "$MT5_LOGIN" "$MT5_PASSWORD" "$MT5_SERVER" > "$ini" )
# A broker's own build knows its servers (Exness: "MetaTrader 5 EXNESS"); else MetaQuotes' generic one.
dir=$(cd "$WINEPREFIX/drive_c/Program Files" && ls -d "MetaTrader 5 "* 2>/dev/null | head -1)
dir=${dir:-MetaTrader 5}
export MT5_TERMINAL="C:\\Program Files\\$dir\\terminal64.exe"
echo "terminal: $dir"
wine "$MT5_TERMINAL" '/config:C:\mt5start.ini' & tpid=$!
sleep 90
rm -f "$ini"
wine 'C:\Python311\python.exe' 'C:\bridge.py' & pid=$!
stop() { kill "$pid" "$tpid" 2>/dev/null; "$ws" -k; kill "$xpid" 2>/dev/null; rm -f "$ini"; }
while kill -0 "$pid" 2>/dev/null; do
  sleep 30
  if [ "$(stat -c %Y "$cfg/secrets.env")" != "$stamp" ]; then
    echo "secrets changed: restarting MT5"; stop; exit 0
  fi
done
stop
exit 1
