"""Phase 1 worker: every minute, sync Alpaca fills into the database and rebuild trades.

    python -m desk_worker.main          # loop, syncing each minute from 04:00 to 20:30 New York time
    python -m desk_worker.main --once   # one sync, for a cron job

Environment: DATABASE_URL, DESK_USER_ID, ALPACA_KEY_ID, ALPACA_SECRET_KEY,
optional ALPACA_PAPER (default "true") and ALPACA_FEED (default "iex").
"""

from __future__ import annotations

import argparse
import logging
import os
import sys
import time as clock
from datetime import datetime, time, timedelta, timezone

from .alpaca import Alpaca
from .db import DeskDB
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
    trades = build_trades(fills, plans, limits, implied=implied, now=now)
    db.save_trades(trades)

    db.mark_prices(broker.latest_prices(db.open_trade_symbols()))
    db.record_sync(now)
    db.commit()
    return {"activities": len(activities), "new_fills": added, "trades": len(trades)}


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

    try:
        while True:
            now = datetime.now(timezone.utc)
            if args.once or active(now):
                try:
                    log.info("sync %s", sync_once(db, broker, now))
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
