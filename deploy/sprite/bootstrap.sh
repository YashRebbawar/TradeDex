#!/usr/bin/env bash
# Prepares a Sprite for the desk: public settings, web-push keys made on the machine, the build, the worker's packages.
# Usage: bootstrap.sh SUPABASE_URL SUPABASE_ANON_KEY APP_URL      (run from the repository checkout, ~/desk)
set -euo pipefail
url=$1 anon=$2 app=$3
cfg=$HOME/desk-config
mkdir -p -m 700 "$cfg"

python3 -m venv "$HOME/venv"
"$HOME/venv/bin/pip" install -q -r worker/requirements.txt

# Web-push keys: made here, never leave the machine (the public half goes into the browser bundle by design).
if [ ! -f "$cfg/vapid.env" ]; then
  "$HOME/venv/bin/python" - "$cfg/vapid.env" <<'PY'
import base64, os, sys
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.hazmat.primitives import serialization
k = ec.generate_private_key(ec.SECP256R1())
b64 = lambda b: base64.urlsafe_b64encode(b).rstrip(b"=").decode()
priv = b64(k.private_numbers().private_value.to_bytes(32, "big"))
pub = b64(k.public_key().public_bytes(serialization.Encoding.X962, serialization.PublicFormat.UncompressedPoint))
fd = os.open(sys.argv[1], os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
with os.fdopen(fd, "w") as f:
    f.write(f"VAPID_PRIVATE_KEY='{priv}'\nNEXT_PUBLIC_VAPID_PUBLIC_KEY='{pub}'\n")
PY
fi

umask 077
cat > "$cfg/public.env" <<CFG
NEXT_PUBLIC_SUPABASE_URL='$url'
NEXT_PUBLIC_SUPABASE_ANON_KEY='$anon'
APP_URL='$app'
ALPACA_FEED='iex'
ALPACA_PAPER='true'
CFG

npm ci --no-audit --no-fund
set -a; . "$cfg/public.env"; . "$cfg/vapid.env"; set +a
npm run build
echo "bootstrap done"
