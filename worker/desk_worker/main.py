"""Worker: every minute, sync Alpaca fills into trades and ring alerts that are due.

    python -m desk_worker.main          # loop, syncing each minute from 04:00 to 20:30 New York time
    python -m desk_worker.main --once   # one sync, for a cron job

Environment: DATABASE_URL, DESK_USER_ID, ALPACA_KEY_ID, ALPACA_SECRET_KEY,
optional ALPACA_PAPER (default "true") and ALPACA_FEED (default "iex").
Alerts: VAPID_PRIVATE_KEY and VAPID_SUBJECT for web push; RESEND_API_KEY and ALERT_EMAIL_FROM for email.
"""

from __future__ import annotations

import argparse
import logging
import os
import sys
import time as clock
from datetime import datetime, time, timedelta, timezone

from .alerts import Alert, Quote, due
from .alpaca import Alpaca
from .db import DeskDB
from .notify import Notifier
from .trade_builder import NY, build_trades, ny_date

log = logging.getLogger("desk_worker")

# Pre-market through after-hours, when fills can happen.
ACTIVE_FROM = time(4, 0)
ACTIVE_TO = time(20, 30)
# Re-read a little before the last sync so fills that land late are not missed; inserts are idempotent.
OVERLAP = timedelta(minutes=10)


def sync_once(db: DeskDB, broker: Alpaca, now: datetime) -> dict:
    limits = db.limits()
    since = db.last_sync()
    activities = broker.fill_activities(since - OVERLAP if since else now - timedelta(days=30))
    added = db.save_fills([broker.to_fill(a) for a in activities])

    fills = db.recent_fills(days=7)
    plans = db.plans_since(ny_date(now - timedelta(days=7)))
    entry_orders = {f.broker_order_id for f in fills if f.leg == "entry"}
    implied = {oid: p for oid in entry_orders if (p := broker.implied_plan(oid)) is not None}
    trades = build_trades(fills, plans, limits, implied=implied, now=now, approved_entries=db.approved_entry_ids())
    db.save_trades(trades)

    db.mark_prices(broker.latest_prices(db.open_trade_symbols()))
    db.record_sync(now)
    db.commit()
    return {"activities": len(activities), "new_fills": added, "trades": len(trades)}


def check_alerts(db: DeskDB, broker: Alpaca, notifier: Notifier, now: datetime) -> int:
    """Rings each due alert once: claim it, then push (or email when push is missing or fails)."""
    rules = [Alert(**{**r, "time": r["time"]}) for r in db.open_alerts()]
    if not rules:
        return 0
    symbols = [r.symbol for r in rules if r.symbol and r.type not in ("time", "flat-by", "opening-bell")]
    quotes = {s: Quote(p, prev) for s, (p, prev) in broker.snapshots(symbols).items()}
    subs = db.push_subscriptions()
    email_to = db.notify_email()
    rung = 0
    for alert, message in due(rules, quotes, now):
        if not db.mark_fired(alert.id, now, None):
            continue
        db.commit()  # claimed before sending: a crash after this never rings twice
        url = "/orders" if alert.type in ("stop", "flat-by") else "/"
        sent, gone = (0, [])
        if alert.channel == "push":
            sent, gone = notifier.push(subs, "Day Trading Desk", message, tag=alert.id, url=url)
            db.drop_push(gone)
        if sent == 0 and not notifier.email(email_to, f"Alert: {alert.note or message}", message):
            db.conn.execute("update alerts set error = %s where id = %s", ("Not delivered: no push subscription or email set up", alert.id))
        db.commit()
        rung += 1
    return rung


def active(now: datetime) -> bool:
    ny = now.astimezone(NY)
    return ny.weekday() < 5 and ACTIVE_FROM <= ny.time() <= ACTIVE_TO


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--once", action="store_true", help="sync once and exit")
    args = ap.parse_args()
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")

    env = os.environ
    paper = env.get("ALPACA_PAPER", "true").lower() != "false"
    if not paper:
        log.error("Live keys are not used before the Phase 4 gate. Set ALPACA_PAPER=true.")
        return 2
    broker = Alpaca(env["ALPACA_KEY_ID"], env["ALPACA_SECRET_KEY"], paper=True, feed=env.get("ALPACA_FEED", "iex"))
    db = DeskDB(env["DATABASE_URL"], env["DESK_USER_ID"])
    notifier = Notifier(env.get("VAPID_PRIVATE_KEY"), env.get("VAPID_SUBJECT"), env.get("RESEND_API_KEY"), env.get("ALERT_EMAIL_FROM"))

    try:
        while True:
            now = datetime.now(timezone.utc)
            if args.once or active(now):
                try:
                    log.info("sync %s", sync_once(db, broker, now))
                    rung = check_alerts(db, broker, notifier, now)
                    if rung:
                        log.info("alerts rung: %d", rung)
                except Exception as e:  # keep looping; the error is shown in the app
                    db.rollback()
                    log.exception("sync failed")
                    db.record_sync(now, error=f"{type(e).__name__}: {e}"[:500])
                    db.commit()
                    if args.once:
                        return 1
            if args.once:
                return 0
            clock.sleep(60 - datetime.now().second)
    finally:
        db.close()


if __name__ == "__main__":
    sys.exit(main())
