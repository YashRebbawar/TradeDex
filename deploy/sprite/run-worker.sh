#!/usr/bin/env bash
# The worker service: waits for the secrets and your account, makes your Settings row once, then runs the loop.
set -uo pipefail
cfg=$HOME/desk-config
cd "$HOME/desk/worker"
until [ -f "$cfg/secrets.env" ]; do echo "waiting for the setup form"; sleep 30; done
set -a; . "$cfg/public.env"; . "$cfg/vapid.env"; . "$cfg/secrets.env"; set +a
export ALPACA_KEY_ID=$ALPACA_PAPER_KEY_ID ALPACA_SECRET_KEY=$ALPACA_PAPER_SECRET_KEY
export VAPID_SUBJECT="mailto:$ALLOWED_EMAIL" DESK_KEEP_AWAKE=1 DESK_SECRETS_FILE="$cfg/secrets.env"
unset SUPABASE_SERVICE_ROLE_KEY NEXT_PUBLIC_SUPABASE_ANON_KEY
while :; do
  DESK_USER_ID=$("$HOME/venv/bin/python" - <<'PY'
import os, psycopg
with psycopg.connect(os.environ["DATABASE_URL"], connect_timeout=10) as c:
    row = c.execute("select id::text from auth.users where lower(email) = lower(%s)", (os.environ["ALLOWED_EMAIL"],)).fetchone()
    if row:
        c.execute("insert into public.settings (user_id) values (%s) on conflict (user_id) do nothing", (row[0],))
        print(row[0])
PY
  ) && [ -n "$DESK_USER_ID" ] && break
  echo "no Supabase user with the sign-in email yet (or the database is unreachable); retrying in a minute"
  sleep 60
done
export DESK_USER_ID
exec "$HOME/venv/bin/python" -m desk_worker.main
