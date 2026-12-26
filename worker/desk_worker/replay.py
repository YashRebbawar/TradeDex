"""The nightly replay of the gold rules over the last eight months, for the daily Claude review.

    nice -n 15 python -m desk_worker.replay

The worker starts it as its own low-priority process after gold's daily close, and once when there has never been
one, so it cannot delay a signal or a trade. It keeps the price history in GOLD_HISTORY_DIR (default
~/desk-config/gold-history): the first run costs about 15 Twelve Data credits, each later one 2. Every trade is
saved to gold_replay_trades, so the review can score any group of them with a query, and the totals go to the Gold
page. Learned rules are not applied here: the review compares with and without them.
"""

from __future__ import annotations

import json
import logging
import os
import subprocess
import sys
import time as clock
from datetime import datetime, time, timedelta, timezone
from pathlib import Path

import requests

from . import backtest, gold, paper
from .db import DeskDB
from .gold import Candle

log = logging.getLogger("desk_worker.replay")

DAYS = 240
PAGE = 5000  # the most candles one credit buys
MAX_PAGES = 20
GAP = 15  # seconds between requests: half of the free plan's 8 a minute stays free for the live signals
AFTER = time(17, 5)  # New York: gold has just closed for the day, and the review follows at 20:42 or 21:42
RETRY = timedelta(hours=1)  # a failed first run can cost 15 credits, so not more often


def fetch(key: str, interval: str, count: int, end: datetime, now: datetime) -> list[Candle]:
    r = requests.get(gold.URL, params={"symbol": gold.SYMBOL, "interval": interval, "outputsize": count, "timezone": "UTC",
                                       "end_date": f"{end:%Y-%m-%d %H:%M:%S}", "apikey": key}, timeout=60)
    try:
        data = r.json()
    except ValueError:
        raise gold.GoldApiError(f"Twelve Data answered {r.status_code} without JSON") from None
    return gold.parse(data, interval, now)


def load(path: Path) -> list[Candle]:
    try:
        return [Candle(datetime.fromtimestamp(t, timezone.utc), o, h, l, c) for t, o, h, l, c in json.loads(path.read_text())]
    except (OSError, ValueError, TypeError):
        return []  # none yet, or damaged: fetched again


def store(path: Path, cs: list[Candle]) -> None:
    path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    part = path.with_suffix(".part")
    part.write_text(json.dumps([[int(c.at.timestamp()), c.o, c.h, c.l, c.c] for c in cs]))
    part.replace(path)


def history(path: Path, minutes: int, now: datetime, get, pause=clock.sleep) -> tuple[list[Candle], int]:
    """The kept candles plus those since, back to DAYS ago, and the requests it took. Pages go backwards from now
    until they meet the kept ones, and nothing is stored before they do, so a stopped run leaves no hole."""
    start, step = now - timedelta(days=DAYS), timedelta(minutes=minutes)
    kept = {c.at: c for c in load(path)}
    goal = max(kept) if kept else start
    end, used = now, 0
    while used < MAX_PAGES:
        if used:
            pause(GAP)
        count = min(PAGE, int((end - goal) / step) + 10)
        page = get(f"{minutes}min", count, end)
        used += 1
        new = [c for c in page if c.at not in kept]
        kept |= {c.at: c for c in page}
        if not new or page[0].at <= goal:
            break
        end = page[0].at - step
    else:
        raise gold.GoldApiError(f"the {minutes}-minute history did not join up after {MAX_PAGES} requests")
    out = [kept[t] for t in sorted(kept) if t >= start]
    store(path, out)
    return out, used


def rows(c5: list[Candle], c15: list[Candle], now: datetime) -> tuple[list[dict], dict]:
    """Every replayed trade as a row, and the totals per timeframe for the Gold page."""
    from .main import active

    out, frames = [], {}
    for tf, f in gold.FRAMES.items():
        sig, filt, settle = backtest.frame_candles(tf, c5, c15, now)
        if len(sig) < 30:
            continue
        trades = backtest.replay_frame(f, sig, filt, settle)
        for t in trades:
            s, ctx = t.signal, t.context
            at = s["candle_at"] + timedelta(minutes=f.minutes)
            pnl = (t.r * s["risk"] - paper.spread(at)) * paper.ounces()
            out.append({"at": at, "timeframe": tf, "side": s["side"], "setup": s["setup"], "session": ctx["session"], "ist_block": ctx["ist_block"],
                        "with_trend": ctx["with_trend"], "confidence": s["confidence"], "awake": active(at), "result": t.result,
                        "r": round(t.r, 3), "risk": s["risk"], "pnl_usd": round(pnl, 2)})
        frames[tf] = {**backtest.frame_result(trades), "from": sig[0].at.isoformat(), "to": sig[-1].at.isoformat()}
    return out, frames


def due(now: datetime, state: dict | None, tried: datetime | None = None) -> bool:
    """After the daily close on a New York weekday, once a day; at once when there has never been a replay.
    A failed one is tried again after an hour."""
    if tried and now - tried < RETRY:
        return False
    last = (state or {}).get("at")
    if not last:
        return True
    ny = now.astimezone(gold.NY)
    return ny.weekday() < 5 and ny.time() >= AFTER and datetime.fromisoformat(last).astimezone(gold.NY).date() != ny.date()


class Job:
    """Starts the replay beside the worker."""

    def __init__(self) -> None:
        self.proc: subprocess.Popen | None = None
        self.tried: datetime | None = None

    def check(self, db: DeskDB, now: datetime) -> None:
        if self.proc is not None:
            if self.proc.poll() is None:
                return
            log.info("gold replay ended (%s)", self.proc.returncode)
            self.proc = None
        if self.tried and now - self.tried < RETRY or not due(now, db.gold_replay(), self.tried):
            return
        self.tried = now
        self.proc = subprocess.Popen(["nice", "-n", "15", sys.executable, "-m", "desk_worker.replay"])
        log.info("gold replay started")


def run(db: DeskDB, key: str, folder: Path, now: datetime, pause=clock.sleep) -> dict:
    used = 0

    def get(interval: str, count: int, end: datetime) -> list[Candle]:
        nonlocal used
        used += 1
        return fetch(key, interval, count, end, now)

    try:
        c5, _ = history(folder / "5min.json", 5, now, get, pause)
        pause(GAP)
        c15, _ = history(folder / "15min.json", 15, now, get, pause)
    finally:
        db.add_gold_credits(now.date(), used)
        db.commit()
    trades, frames = rows(c5, c15, now)
    if not trades:
        raise RuntimeError("the replay found no trades, so the last one was kept")
    state = {"at": now.isoformat(), "from": c5[0].at.isoformat(), "to": c5[-1].at.isoformat(), "trades": len(trades), "error": None}
    db.save_gold_replay(trades, state)
    db.save_gold_backtest({"at": now.isoformat(), "cost": backtest.SAVE_COST, "frames": frames})
    db.commit()
    return state


def main() -> int:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s replay: %(message)s")
    now = datetime.now(timezone.utc)
    folder = Path(os.environ.get("GOLD_HISTORY_DIR") or Path.home() / "desk-config" / "gold-history")
    db = DeskDB(os.environ["DATABASE_URL"], os.environ["DESK_USER_ID"])
    try:
        state = run(db, os.environ["TWELVE_DATA_API_KEY"], folder, now)
        log.info("%d trades, %s to %s, in %.0f seconds", state["trades"], state["from"][:10], state["to"][:10],
                 (datetime.now(timezone.utc) - now).total_seconds())
        return 0
    except Exception as e:
        db.rollback()
        # A failed request's message holds its address, and the address holds the key.
        why = str(e) if isinstance(e, (gold.GoldApiError, RuntimeError)) else ""
        db.fail_gold_replay(now, f"{type(e).__name__}: {why}"[:300])
        db.commit()
        log.error("failed: %s %s", type(e).__name__, why)
        return 1
    finally:
        db.close()


if __name__ == "__main__":
    sys.exit(main())
