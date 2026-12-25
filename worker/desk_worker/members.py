"""The other people on the desk: copies the owner's gold and Bitcoin signals to each member and trades them on that
member's own MT5 DEMO account.

    python -m desk_worker.members

It runs apart from the owner's worker (service desk-users), so nothing a member does can delay or stop the owner's
trading. Each member has their own MT5 terminal and bridge (deploy/mt5/run-member.sh) with their own Wine folder, port
and token, and their own rows in every table. Trades use the same code, limits and demo lock as the owner's; on top,
MT5 must be signed in to the exact account the member saved.

Environment: DATABASE_URL, DESK_USER_ID (the owner), optional VAPID_PRIVATE_KEY and VAPID_SUBJECT for alerts.
"""

from __future__ import annotations

import base64
import copy
import logging
import os
import re
import secrets
import shutil
import signal
import subprocess
import sys
import time as clock
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path
from urllib.parse import urlsplit

from . import btc as btcmod
from . import gold as goldmod
from . import mt5 as mt5mod
from .db import DeskDB
from .notify import Notifier

log = logging.getLogger("desk_worker.members")

CONFIG = Path(os.environ.get("DESK_CONFIG", Path.home() / "desk-config"))
FOLDER = CONFIG / "members"  # tokens and terminal logs, readable by this user only
SCRIPT = Path(__file__).resolve().parents[2] / "deploy" / "mt5" / "run-member.sh"
LOOP = 10  # seconds
PASS_EVERY = timedelta(seconds=60)  # follow open trades at least this often; a new signal is entered at once
FREE_MB = 900  # memory that must be free before another terminal starts
GIVE_UP = timedelta(minutes=10)  # a terminal that has not answered by then is started again
RETRY = timedelta(minutes=5)
SERVER = re.compile(r"[A-Za-z0-9][A-Za-z0-9 ._-]{2,63}")
PASSWORD = re.compile(r"[!-~]{4,64}")
# Browsers' push services. A member's subscription is their own text, so nothing else is ever contacted.
PUSH_HOSTS = ("fcm.googleapis.com", "web.push.apple.com", ".push.apple.com", ".push.services.mozilla.com", ".notify.windows.com")
TURNED_DOWN = re.compile(r"^waiting for MT5:.*(?:\(-6\)|authorization failed|invalid account)", re.I | re.M)
REFUSED = "MT5 refused this sign-in. Check the account number, password and server, then save again."
NOT_DEMO = "This is not a demo account. The desk only trades MT5 demo accounts."

GOLD_SIGNAL = "created_at, candle_at, timeframe, side, setup, entry, stop, tp1, tp2, tp3, risk, confidence, checklist, reasoning, outcome, outcome_at, result_r"
BTC_SIGNAL = "created_at, candle_at, timeframe, side, setup, entry, stop, tp1, tp2, tp3, risk, spread, reasoning, outcome, outcome_at, result_r, pnl_usd, pattern, lesson"
GOLD_STATE = "updated_at, read_at, price, state, reason, snapshot, pace, last_error, windows, frames"
BTC_STATE = "updated_at, read_at, price, spread, frames, mood, last_error"


def decrypt(key: bytes, user_id: str, text: str) -> str:
    """The password saved by src/lib/member-secret.ts: base64 of nonce, ciphertext and tag, bound to the user id."""
    from cryptography.hazmat.primitives.ciphers.aead import AESGCM
    raw = base64.b64decode(text)
    return AESGCM(key).decrypt(raw[:12], raw[12:], user_id.encode()).decode()


def as_member(db: DeskDB, user_id: str) -> DeskDB:
    """The same connection, reading and writing only this member's rows. Take a new one for each use."""
    m = copy.copy(db)
    m.user_id = user_id
    return m


def mirror(db: DeskDB, member: str) -> list[dict]:
    """Copies the owner's signals and readings to the member's own rows. Returns the signals that are new to them.
    The copy keeps created_at, so the trader's 5-minute limit counts from the real signal."""
    new = []
    for book, cols, key in (("gold", GOLD_SIGNAL, "user_id, timeframe, candle_at, setup, side"), ("btc", BTC_SIGNAL, "user_id, timeframe, candle_at")):
        settled = [c for c in ("outcome", "outcome_at", "result_r", "pnl_usd", "pattern", "lesson") if c in cols.split(", ")]
        same = " and ".join(f"m.{c.strip()} = s.{c.strip()}" for c in key.split(",")[1:])
        rows = db.conn.execute(
            f"""insert into {book}_signals (user_id, {cols})
                select %(m)s, {", ".join("s." + c for c in cols.split(", "))} from {book}_signals s
                 where s.user_id = %(o)s and s.created_at > now() - interval '90 days'
                   and not exists (select 1 from {book}_signals m where m.user_id = %(m)s and {same} and m.outcome = s.outcome)
                on conflict ({key}) do update set {", ".join(f"{c} = excluded.{c}" for c in settled)}
                returning id, (xmax = 0) as added, created_at, timeframe, side, entry, stop, tp1, tp2, tp3, outcome""",
            {"m": member, "o": db.user_id}).fetchall()
        new += [{**r, "book": book} for r in rows if r["added"] and r["outcome"] == "open"]
    for book, cols, extra in (("gold", GOLD_STATE, ""), ("btc", BTC_STATE, ", mt5_on")):  # off, unless connecting MT5 made the row first
        names = cols.split(", ")
        db.conn.execute(
            f"""insert into {book}_state (user_id, {cols}{extra})
                select %(m)s, {", ".join("s." + c for c in names)}{", false" if extra else ""} from {book}_state s
                 where s.user_id = %(o)s
                   and not exists (select 1 from {book}_state m where m.user_id = %(m)s and m.updated_at = s.updated_at)
                on conflict (user_id) do update set {", ".join(f"{c} = excluded.{c}" for c in names)}""",
            {"m": member, "o": db.user_id})
    feed = db.conn.execute(
        """insert into calendar_feeds (user_id, feed, fetched_at, rows, last_error, updated_at)
           select %(m)s, feed, fetched_at, rows, last_error, updated_at from calendar_feeds o where user_id = %(o)s and feed = 'macro'
             and not exists (select 1 from calendar_feeds m where m.user_id = %(m)s and m.feed = 'macro' and m.updated_at = o.updated_at)
           on conflict (user_id, feed) do update set fetched_at = excluded.fetched_at, rows = excluded.rows,
             last_error = excluded.last_error, updated_at = excluded.updated_at returning feed""", {"m": member, "o": db.user_id}).fetchone()
    if feed:
        db.conn.execute("delete from macro_events where user_id = %s", (member,))
        db.conn.execute(
            """insert into macro_events (user_id, key, at, time_known, name, kind, top, source, fetched_at)
               select %s, key, at, time_known, name, kind, top, source, fetched_at from macro_events where user_id = %s""", (member, db.user_id))
    db.commit()
    return new


def push_ok(endpoint: str) -> bool:
    u = urlsplit(endpoint)
    host = (u.hostname or "").lower()
    return u.scheme == "https" and u.port in (None, 443) and any(host == h or (h[0] == "." and host.endswith(h)) for h in PUSH_HOSTS)


def announce(db: DeskDB, notifier: Notifier, new: list[dict], now: datetime) -> None:
    subs = [s for s in db.push_subscriptions() if push_ok(s["endpoint"])]
    for s in new if subs else []:
        if now - s["created_at"] > mt5mod.MAX_AGE:
            continue  # history copied for a new member
        name, digits, url = ("gold", 2, "/gold") if s["book"] == "gold" else ("Bitcoin", 0, "/btc")
        p = lambda k: f"{float(s[k]):,.{digits}f}"  # noqa: E731
        targets = " / ".join(p(k) for k in ("tp1", "tp2", "tp3") if s[k] is not None)
        _, gone = notifier.push(subs, f"{name[0].upper()}{name[1:]} signal, {mt5mod.LABEL.get(s['timeframe'], s['timeframe'])}",
                                f"{s['side'].upper()} {name} {p('entry')}, stop {p('stop')}, targets {targets}. Not advice.",
                                tag=f"{s['book']}-{s['id']}", url=url)
        db.drop_push(gone)


def free_mb() -> int:
    with open("/proc/meminfo", encoding="ascii") as f:
        return next(int(line.split()[1]) // 1024 for line in f if line.startswith("MemAvailable"))


class Terminal:
    """One member's MT5 terminal and bridge, as a child process."""

    def __init__(self, m: dict, password: str, now: datetime):
        self.id, self.port, self.saved_at, self.started = str(m["user_id"]), m["port"], m["mt5_saved_at"], now
        self.login = int(m["mt5_login"])
        self.up = False  # it has answered since it started
        FOLDER.mkdir(mode=0o700, parents=True, exist_ok=True)
        token = secrets.token_urlsafe(32)
        self.token_file, self.log_file = FOLDER / f"{self.id}.token", FOLDER / f"{self.id}.log"
        for path, text in ((self.token_file, token), (self.log_file, "")):
            with os.fdopen(os.open(path, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600), "w") as f:
                f.write(text)
        self.bridge = mt5mod.Bridge(f"http://127.0.0.1:{self.port}", token, timeout=10)
        # Only what the terminal needs: none of the desk's own keys.
        env = {k: v for k, v in os.environ.items() if k in ("HOME", "PATH", "USER", "LANG", "SHELL")}
        env |= {"MEMBER_ID": self.id, "MT5_BRIDGE_PORT": str(self.port), "MEMBER_DISPLAY": str(100 + self.port - 18820),
                "MEMBER_TOKEN_FILE": str(self.token_file), "MT5_LOGIN": m["mt5_login"], "MT5_PASSWORD": password, "MT5_SERVER": m["mt5_server"]}
        with open(self.log_file, "a", encoding="utf-8") as out:
            self.proc = subprocess.Popen(["bash", str(SCRIPT)], env=env, stdout=out, stderr=subprocess.STDOUT,
                                         stdin=subprocess.DEVNULL, start_new_session=True)

    def refused(self) -> bool:
        """MT5 turned the sign-in down three times. Once can also mean that it is still signing in for the first time."""
        return len(TURNED_DOWN.findall(self.log_file.read_text(encoding="utf-8", errors="replace"))) >= 3

    def stop(self) -> None:
        if self.proc.poll() is None:
            self.proc.send_signal(signal.SIGTERM)  # the script then ends Wine in its own folder
            try:
                self.proc.wait(timeout=20)
            except subprocess.TimeoutExpired:
                pass
        try:
            os.killpg(self.proc.pid, signal.SIGKILL)
        except ProcessLookupError:
            pass


class Desk:
    def __init__(self, db: DeskDB, notifier: Notifier):
        self.db, self.notifier = db, notifier
        self.terminals: dict[str, Terminal] = {}
        self.wait: dict[str, tuple[datetime, datetime | None]] = {}  # the login it failed with, and when to try again
        self.passed: dict[str, datetime] = {}

    def say(self, m: dict, state: str, note: str = "") -> None:
        self.db.conn.execute("update members set mt5_state = %s, mt5_note = %s, mt5_checked_at = now() where user_id = %s", (state, note, m["user_id"]))
        self.db.commit()

    def drop(self, uid: str) -> None:
        t = self.terminals.pop(uid, None)
        if t:
            t.stop()
            t.token_file.unlink(missing_ok=True)

    def fail(self, m: dict, note: str, retry_at: datetime | None) -> None:
        self.drop(str(m["user_id"]))
        self.wait[str(m["user_id"])] = (m["mt5_saved_at"], retry_at)
        self.say(m, "failed", note)

    def start(self, m: dict, now: datetime) -> None:
        uid = str(m["user_id"])
        held = self.wait.get(uid)
        if held and held[0] == m["mt5_saved_at"] and (held[1] is None or now < held[1]):
            return  # the same login failed: wait, or until it is saved again
        if any(not t.up for t in self.terminals.values()):
            return self.say(m, "waiting", "Another MT5 is starting. Yours is next.")
        if free_mb() < FREE_MB:
            return self.say(m, "full", "The server has no memory left for another MT5. The owner needs a bigger server.")
        try:
            password = decrypt(base64.b64decode((CONFIG / "members.key").read_text()), uid, m["mt5_secret"])
        except Exception:
            log.warning("cannot read the saved password of %s", uid)
            return self.fail(m, "The saved password cannot be read. Save your MT5 details again.", None)
        # The same checks as the form: these values go into MT5's start-up file.
        if not (PASSWORD.fullmatch(password) and SERVER.fullmatch(m["mt5_server"] or "")):
            return self.fail(m, REFUSED, None)
        self.terminals[uid] = Terminal(m, password, now)
        log.info("started MT5 for %s on port %s", uid, m["port"])
        self.say(m, "starting", "Starting your MT5. The first time takes about five minutes.")

    def follow(self, m: dict, now: datetime) -> bool:
        """Keeps the member's terminal as they saved it. True when it answers as their demo account."""
        uid = str(m["user_id"])
        t = self.terminals.get(uid)
        if t and t.saved_at != m["mt5_saved_at"]:
            self.drop(uid)
            t = None
        if not m["mt5_secret"]:
            self.drop(uid)
            return False
        if t is None:
            self.start(m, now)
            return False
        if t.refused() and not t.up:
            self.fail(m, REFUSED, None)
            return False
        if t.proc.poll() is not None:
            self.fail(m, "MT5 stopped. It starts again within five minutes.", now + RETRY)
            return False
        try:
            st = t.bridge.call("status")
        except mt5mod.BridgeError:
            if now - t.started > GIVE_UP and not t.up:
                self.fail(m, "MT5 did not start. It is tried again within five minutes.", now + RETRY)
            return t.up  # a running one that is briefly away: the pass records why
        if st.get("login") != t.login:
            return False
        if not st.get("demo"):
            self.fail(m, NOT_DEMO, None)
            return False
        t.up = True
        self.wait.pop(uid, None)
        return True

    def trade(self, m: dict, now: datetime) -> None:
        uid, t = str(m["user_id"]), self.terminals[str(m["user_id"])]
        for market in (mt5mod.GOLD, btcmod.MARKET):
            if market is mt5mod.GOLD and not goldmod.gold_open(now) and now.minute % 5:
                continue
            db = as_member(self.db, uid)
            try:
                log.info("%s %s", uid[:8], mt5mod.run(db if market is mt5mod.GOLD else db.btc(), t.bridge, now, market, login=t.login))
            except Exception:
                self.db.rollback()
                log.exception("mt5 %s failed for %s", market.name, uid)
        self.passed[uid] = now
        self.say(m, "running")

    def tell_owner(self) -> None:
        """A push to the owner for each person who signed up themselves."""
        rows = self.db.conn.execute(
            "update members set told_owner = true where not told_owner returning email, pending").fetchall()
        self.db.commit()  # first, so a failing push is not repeated every pass
        subs = self.db.push_subscriptions() if rows else []
        for r in rows if subs else []:
            title = "New user wants to join" if r["pending"] else "New user joined"
            _, gone = self.notifier.push(subs, title, f"{r['email']}. " + ("Approve or decline in Settings, Users." if r["pending"] else "See Settings, Users."),
                                         tag="signup", url="/settings")
            self.db.drop_push(gone)
        if rows:
            self.db.commit()

    def step(self, now: datetime) -> None:
        try:
            self.tell_owner()
        except Exception:
            self.db.rollback()
            log.exception("could not tell the owner about a sign-up")
        members = self.db.conn.execute(
            "select user_id, active, port, mt5_login, mt5_server, mt5_secret, mt5_saved_at from members where user_id <> %s order by created_at",
            (self.db.user_id,)).fetchall()
        self.db.commit()
        active = [m for m in members if m["active"]]
        for uid in set(self.terminals) - {str(m["user_id"]) for m in active}:
            self.drop(uid)
        clean({str(m["user_id"]) for m in active if m["mt5_secret"]})
        for m in active:
            uid = str(m["user_id"])
            try:  # one member's trouble never touches another's
                new = mirror(self.db, uid)
                if self.follow(m, now) and (new or now - self.passed.get(uid, datetime.min.replace(tzinfo=timezone.utc)) >= PASS_EVERY):
                    self.trade(m, datetime.now(timezone.utc) if new else now)
                if new:  # after the order, so an alert never delays it
                    announce(as_member(self.db, uid), self.notifier, new, now)
                    self.db.commit()
            except Exception:
                self.db.rollback()
                log.exception("member %s failed", uid)

    def close(self) -> None:
        for uid in list(self.terminals):
            self.drop(uid)


def clean(keep: set[str]) -> None:
    """Removes the MT5 folders of people who were removed: they hold a signed-in terminal."""
    home = Path.home() / ".mt5-users"
    for d in home.iterdir() if home.is_dir() else []:
        try:
            uuid.UUID(d.name)
        except ValueError:
            continue
        if d.name not in keep and not d.is_symlink():
            shutil.rmtree(d, ignore_errors=True)
            for ext in ("token", "log"):
                (FOLDER / f"{d.name}.{ext}").unlink(missing_ok=True)


def main() -> int:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    env = os.environ
    db = DeskDB(env["DATABASE_URL"], env["DESK_USER_ID"])
    desk = Desk(db, Notifier(env.get("VAPID_PRIVATE_KEY"), env.get("VAPID_SUBJECT"), None, None))
    signal.signal(signal.SIGTERM, lambda *_: sys.exit(0))
    try:
        while True:
            began = clock.monotonic()
            try:
                db.ensure()
                desk.step(datetime.now(timezone.utc))
            except Exception:
                try:
                    db.rollback()
                except Exception:  # noqa: BLE001 - the next loop reconnects
                    pass
                log.exception("pass failed")
            clock.sleep(max(1, LOOP - (clock.monotonic() - began)))
    finally:
        desk.close()
        db.close()


if __name__ == "__main__":
    sys.exit(main())
