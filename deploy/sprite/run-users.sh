#!/usr/bin/env bash
# The users service: every other person's MT5 demo terminal and their trades (worker/desk_worker/members.py).
set -uo pipefail
cfg=$HOME/desk-config
cd "$HOME/desk/worker"
until [ -f "$cfg/secrets.env" ]; do echo "waiting for the setup form"; sleep 30; done
owner=$(. "$cfg/secrets.env"; echo "$ALLOWED_EMAIL")
export DATABASE_URL=$(. "$cfg/secrets.env"; echo "$DATABASE_URL")
export VAPID_PRIVATE_KEY=$(. "$cfg/vapid.env"; echo "$VAPID_PRIVATE_KEY") VAPID_SUBJECT="mailto:$owner"
export DESK_USER_ID=$(OWNER=$owner "$HOME/venv/bin/python" -c '
import os, psycopg
with psycopg.connect(os.environ["DATABASE_URL"], connect_timeout=10) as c:
    row = c.execute("select id::text from auth.users where lower(email) = lower(%s)", (os.environ["OWNER"],)).fetchone()
    print(row[0] if row else "")')
[ -n "$DESK_USER_ID" ] || { echo "database not reachable, or no user with the owner's email"; sleep 30; exit 1; }
exec "$HOME/venv/bin/python" -m desk_worker.members
