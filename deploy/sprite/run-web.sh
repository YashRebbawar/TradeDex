#!/usr/bin/env bash
# The http service: the one-time setup form until secrets exist, then the app.
set -euo pipefail
cfg=$HOME/desk-config
cd "$HOME/desk"
if [ ! -f "$cfg/secrets.env" ]; then
  exec python3 deploy/sprite/setup_form.py 8080
fi
if [ -f "$cfg/add-keys" ]; then   # add optional keys (email, SEC, Twelve Data, FMP, MT5 demo) to the saved ones, then start the app
  python3 deploy/sprite/setup_form.py 8080 --add
  rm -f "$cfg/add-keys"
fi
set -a; . "$cfg/public.env"; . "$cfg/vapid.env"; . "$cfg/secrets.env"; set +a
unset DATABASE_URL VAPID_PRIVATE_KEY TWELVE_DATA_API_KEY FMP_API_KEY MT5_LOGIN MT5_PASSWORD MT5_SERVER   # the web app needs none of these
exec npx next start -p 8080 -H 0.0.0.0
