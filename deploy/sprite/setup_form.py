"""One-time setup form for the Sprite: takes the secrets in the browser and writes them to a file only the services read.

It runs in place of the web app until ~/desk-config/secrets.env exists, on the Sprite's own URL, which only
the Sprite's owner can open. Nothing is logged or echoed back. After saving, it exits and the service
restarts into the app. To change a secret later, delete secrets.env and restart the http service.

With --add it shows only the optional keys (email, SEC, Twelve Data, FMP, MT5 demo) and merges them into the existing secrets.env:
create ~/desk-config/add-keys and restart the http service. A blank field keeps what is there.
The worker notices the file changed and restarts itself to use them.
"""

from __future__ import annotations

import hmac
import html
import os
import re
import sys
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
from urllib.parse import parse_qs

CONFIG = Path.home() / "desk-config"
SECRETS = CONFIG / "secrets.env"
# On a server with a public address (not a Sprite, whose URL only its owner opens), the installer writes a one-time
# code here and prints it in the terminal: the form then saves nothing without it.
CODE = CONFIG / "setup-code"

FIELDS = [
    # name, label, required, pattern, hint, secret
    ("ALLOWED_EMAIL", "Your sign-in email", True, r"^[^@\s]+@[^@\s]+\.[^@\s]+$",
     "The one address allowed to sign in. Create this user in Supabase first (Authentication, Users, Add user).", False),
    ("SUPABASE_SERVICE_ROLE_KEY", "Supabase service role key", True, r"^(eyJ|sb_secret_)\S{20,}$",
     "Supabase, Project Settings, API Keys: the service_role (or a secret sb_secret_ key). Server only.", True),
    ("DATABASE_URL", "Database connection string", True, r"^postgres(ql)?://\S+$",
     "Supabase, Connect, Session pooler, with your database password filled in. Used by the worker.", True),
    ("ALPACA_PAPER_KEY_ID", "Alpaca paper key id", True, r"^\S{10,}$", "Alpaca, Paper Trading, API Keys.", False),
    ("ALPACA_PAPER_SECRET_KEY", "Alpaca paper secret key", True, r"^\S{20,}$", "Shown once when you make the key.", True),
    ("RESEND_API_KEY", "Resend API key (optional)", False, r"^re_\S+$", "For alert emails and the Saturday report.", True),
    ("ALERT_EMAIL_FROM", "Email sender (optional)", False, r"^.+@.+$", "An address on a domain verified in Resend.", False),
    ("SEC_USER_AGENT", "SEC user agent (optional)", False, r"^.+@.+$", "Your name and email, for 8-K filings.", False),
    ("TWELVE_DATA_API_KEY", "Twelve Data API key (optional)", False, r"^[A-Za-z0-9]{16,64}$",
     "twelvedata.com, API Keys. For gold (XAU/USD) signals; the worker keeps to the daily cap on the Gold page.", True),
    ("FMP_API_KEY", "FMP API key (optional)", False, r"^[A-Za-z0-9]{16,64}$",
     "financialmodelingprep.com, Dashboard. For earnings dates on the Scanner, Watchlist and Planner: one request a day.", True),
    ("MT5_LOGIN", "MT5 demo account number (optional)", False, r"^\d{4,12}$",
     "A DEMO account only: the desk refuses to trade any other. From your broker's demo account email or MT5.", False),
    ("MT5_PASSWORD", "MT5 demo password (optional)", False, r"^\S{4,64}$", "The trading (master) password, not the investor one.", True),
    ("MT5_SERVER", "MT5 demo server (optional)", False, r"^[A-Za-z0-9][A-Za-z0-9 ._-]{2,63}$",
     "Exactly as shown in the account email, for example Exness-MT5Trial8.", False),
]


ADD = "--add" in sys.argv


def fields() -> list:
    return [f for f in FIELDS if not f[2]] if ADD else FIELDS


def page(error: str = "", values: dict | None = None) -> bytes:
    values = values or {}
    rows = []
    if CODE.exists():
        rows.append('<label><b>Setup code</b><input name="SETUP_CODE" type="password" autocomplete="off" spellcheck="false" required>'
                    "<small>Printed in the server's terminal by the installer. Without it nothing is saved.</small></label>")
    for name, label, required, _p, hint, secret in fields():
        value = "" if secret else html.escape(values.get(name, ""))
        rows.append(
            f'<label><b>{html.escape(label)}</b><input name="{name}" type="{"password" if secret else "text"}" '
            f'value="{value}" autocomplete="off" spellcheck="false" {"required" if required else ""}>'
            f"<small>{html.escape(hint)}</small></label>"
        )
    err = f'<p class="err" role="alert">{html.escape(error)}</p>' if error else ""
    return f"""<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<title>Day Trading Desk setup</title>
<style>body{{font:15px system-ui;background:#0b0d10;color:#e6e8eb;max-width:640px;margin:40px auto;padding:0 16px}}
label{{display:grid;gap:4px;margin:14px 0}}input{{padding:8px;border-radius:6px;border:1px solid #333;background:#15181d;color:inherit;font:14px ui-monospace,monospace}}
small{{color:#8b929c}}button{{padding:10px 16px;border:0;border-radius:6px;background:#5b9cff;font-weight:600}}.err{{color:#ff6b6b}}</style>
<h1>Day Trading Desk: {"add optional keys" if ADD else "one-time setup"}</h1>
<p>These go into a file on this server that only the app and the worker read (mode 600). They are not shown again, not logged,
and never sent to the browser. {"A blank field keeps the value already saved." if ADD else "Paper keys only: live keys are added after the paper review."}</p>
{err}<form method="post">{"".join(rows)}<button>Save and start the desk</button></form>""".encode()


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *_args) -> None:  # never log requests: bodies hold secrets
        pass

    def _send(self, body: bytes, status: int = 200) -> None:
        self.send_response(status)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Referrer-Policy", "no-referrer")
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self) -> None:
        self._send(page())

    def do_POST(self) -> None:
        length = int(self.headers.get("Content-Length") or 0)
        if length > 20_000:
            self._send(page("Too much data."), 413)
            return
        form = {k: v[0].strip() for k, v in parse_qs(self.rfile.read(length).decode()).items()}
        if CODE.exists() and not hmac.compare_digest(form.pop("SETUP_CODE", "").encode(), CODE.read_text().strip().encode()):
            self._send(page("The setup code is wrong.", form), 403)
            return
        for name, label, required, pattern, _h, _s in fields():
            value = form.get(name, "")
            if (required and not value) or (value and not re.match(pattern, value)):
                self._send(page(f"Check {label}.", form), 400)
                return
            if name == "DATABASE_URL" and re.search(r"@db\.[a-z0-9]+\.supabase\.co", value):
                self._send(page("That is the direct connection, which needs IPv6. Use the Session pooler string "
                                "(Supabase, Connect, Session pooler).", form), 400)
                return
            if "\n" in value or "'" in value:
                self._send(page(f"{label} has a character that is not allowed.", form), 400)
                return
        CONFIG.mkdir(mode=0o700, exist_ok=True)
        values = {}
        if ADD and SECRETS.exists():  # keep every saved line; set only what was typed now
            for line in SECRETS.read_text().splitlines():
                key, sep, val = line.partition("=")
                if sep:
                    values[key] = val.strip("'")
        values.update({name: form[name] for name, *_ in fields() if form.get(name)})
        tmp = SECRETS.with_suffix(".tmp")
        fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
        with os.fdopen(fd, "w") as f:
            for name, value in values.items():
                f.write(f"{name}='{value}'\n")
        tmp.replace(SECRETS)
        self._send(b"<!doctype html><meta charset=utf-8><body style='font:15px system-ui;background:#0b0d10;color:#e6e8eb;padding:40px'>"
                   b"<p>Saved. The desk is starting: reload this page in about a minute.</p>")
        self.server.done = True  # type: ignore[attr-defined]


def main() -> int:
    port = int(next((a for a in sys.argv[1:] if a.isdigit()), "8080"))
    server = HTTPServer(("0.0.0.0", port), Handler)
    server.done = False  # type: ignore[attr-defined]
    while not server.done:  # type: ignore[attr-defined]
        server.handle_request()
    return 0


if __name__ == "__main__":
    sys.exit(main())
