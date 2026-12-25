#!/usr/bin/env bash
# One member's MetaTrader 5 terminal and bridge, started by worker/desk_worker/members.py, in a Wine folder of its own.
# The folder is a copy of the desk's Wine folder WITHOUT any account, history or log in it, so this terminal can never
# open the owner's account; the bridge also refuses to work on any account but MT5_LOGIN.
set -uo pipefail
umask 077
base=$HOME/.mt5 dir=$HOME/.mt5-users/$MEMBER_ID
export WINEPREFIX=$dir WINEDEBUG=-all WINEARCH=win64
ws=$(command -v wineserver || echo /opt/wine-devel/bin/wineserver)
pid= tpid= xpid=
ini=$dir/drive_c/mt5start.ini
stop() {
  trap - TERM INT EXIT
  rm -f "$ini"
  kill $pid $tpid 2>/dev/null
  [ -d "$dir/drive_c" ] && timeout 10 "$ws" -k 2>/dev/null
  kill $xpid 2>/dev/null
}
trap 'stop; exit 0' TERM INT
trap stop EXIT
nap() { sleep "$1" & wait $!; }  # so that a stop signal is handled at once

# A new account starts from a clean folder, not from the last one's.
if [ "$(cat "$dir/.ready" 2>/dev/null)" != "$MT5_LOGIN" ]; then
  [ -f "$base/drive_c/Python311/python.exe" ] || { echo "the desk's own MT5 is not installed yet"; exit 1; }
  [ "$(df --output=avail -m "$HOME" | tail -1)" -gt 4000 ] || { echo "not enough disk space"; exit 1; }
  rm -rf "$dir"; mkdir -p "$dir"
  tar -C "$base" --ignore-case --wildcards --exclude='*/MetaQuotes' --exclude='*/MetaTrader 5*/Bases' \
    --exclude='*/MetaTrader 5*/logs' --exclude='*accounts.dat' --exclude='*common.ini' --exclude='*mt5start.ini' \
    --exclude='*/Temp/*' -cf - . | tar -C "$dir" -xf - & wait $!
  if [ -n "$(find "$dir" \( -iname accounts.dat -o -iname mt5start.ini \) -print -quit)" ] || ! [ -f "$dir/drive_c/Python311/python.exe" ]; then
    rm -rf "$dir"; echo "could not make a clean copy"; exit 1
  fi
  echo "$MT5_LOGIN" > "$dir/.ready"
fi
timeout 10 "$ws" -k 2>/dev/null; nap 1
cp "$HOME/desk/deploy/mt5/bridge.py" "$dir/drive_c/bridge.py"
export MT5_BRIDGE_TOKEN_FILE="Z:${MEMBER_TOKEN_FILE//\//\\}"
Xvfb ":$MEMBER_DISPLAY" -screen 0 1024x768x24 -nolisten tcp & xpid=$!
export DISPLAY=":$MEMBER_DISPLAY"
nap 2
# As in deploy/sprite/run-mt5.sh: the terminal signs in from a start-up file, removed once it is running.
printf '[Common]\r\nLogin=%s\r\nPassword=%s\r\nServer=%s\r\nKeepPrivate=1\r\nNewsEnable=0\r\n[Experts]\r\nEnabled=1\r\nAllowLiveTrading=1\r\nAllowDllImport=0\r\n' \
  "$MT5_LOGIN" "$MT5_PASSWORD" "$MT5_SERVER" > "$ini"
app=$(cd "$dir/drive_c/Program Files" && ls -d "MetaTrader 5 "* 2>/dev/null | head -1)
export MT5_TERMINAL="C:\\Program Files\\${app:-MetaTrader 5}\\terminal64.exe"
wine "$MT5_TERMINAL" '/config:C:\mt5start.ini' & tpid=$!
nap "${MEMBER_SIGN_IN_WAIT:-90}"
rm -f "$ini"
wine 'C:\Python311\python.exe' 'C:\bridge.py' & pid=$!
wait $pid
exit 1
