"""Replays the gold signal rules over past Twelve Data candles, to see how they would have done.

    python -m desk_worker.backtest              # last ~17 days of 5-minute candles: 2 credits
    python -m desk_worker.backtest --cache DIR  # keep the candles in DIR and reuse them (no credits)
    python -m desk_worker.backtest --cache DIR --all-hours --save  # store the results for the Gold page

Every timeframe is replayed: 5-minute signals on 5-minute candles, 15-minute signals on 15-minute candles, and
1-hour signals on hourly candles made from the 15-minute ones, each with its own trend filter, then broken
down by the IST time of day, so the hours for each timeframe can be chosen from what they did.

Each 5-minute close is read exactly as the worker reads it live (the same 61 and 41 candles, 30 seconds after
the close) and each signal is settled with the exit ladder. The release calendar is not replayed: the fixed
08:25-08:45 New York window stands in for it. Costs are a guess, so the result is shown for several.
"""

from __future__ import annotations

import argparse
import json
import os
from collections import defaultdict
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone

import requests

from . import gold, paper
from .gold import Candle

COSTS = (0.0, 0.5, 1.0, 1.5, 3.0)  # points per trade: spread plus slippage


@dataclass
class Trade:
    signal: dict
    result: str
    r: float
    context: dict = field(default_factory=dict)  # session, IST block, trend: as a paper trade records them

    def net(self, cost: float) -> float:
        return self.r - cost / self.signal["risk"]


def replay(c5: list[Candle], c15: list[Candle], awake=None) -> list[Trade]:
    """5-minute signals at each close (only where `awake(t)` is true, when given), settled on the candles after them.
    Signals still open at the end are left out."""
    return replay_frame(gold.FRAMES["5min"], c5, c15, c5, awake)


def frame_candles(tf: str, c5: list[Candle], c15: list[Candle], now: datetime) -> tuple[list[Candle], list[Candle], list[Candle]]:
    """The signal, filter and settling candles for a timeframe, as the worker builds them live."""
    if tf == "5min":
        return c5, c15, c5
    h1 = gold.aggregate(c15, 60, now)
    if tf == "15min":
        return c15, h1, c15
    return h1, gold.aggregate(c15, 240, now), c15


def replay_frame(f: gold.Frame, sig: list[Candle], filt: list[Candle], settle: list[Candle], awake=None) -> list[Trade]:
    """Each close of `sig` read as the worker reads it (30 seconds after the close, the same candle counts), and
    each signal settled on the `settle` candles after it."""
    trades, j, k = [], 0, 0
    step = timedelta(minutes=f.minutes)
    sstep = settle[1].at - settle[0].at if len(settle) > 1 else step
    end = settle[-1].at + sstep if settle else None
    n = gold.FRAME_CANDLES
    for i in range(29, len(sig)):  # a reading needs 30 candles; live it gets 61
        t = sig[i].at + step + timedelta(seconds=30)
        while j < len(filt) and filt[j].at + timedelta(minutes=f.filter_minutes) <= t:
            j += 1
        while k < len(settle) and settle[k].at + sstep <= t:
            k += 1
        if awake and not awake(t):
            continue
        reading = gold.read(t, sig[max(0, i - n + 1):i + 1], filt[max(0, j - 41):j], None, f)
        s = reading.signal
        if not s:
            continue
        o = gold.outcome(s, settle[k:], end, sstep)
        if o:
            trades.append(Trade(s, o[0], o[2], paper.context(s, reading, t)))
    return trades


BLOCK = 3  # hours of the IST day per row of the breakdown
SAVE_COST = 1.0


def _ist_hour(s: dict) -> int:
    """IST hour at which the signal arrives: when its candle closes."""
    return (s["candle_at"] + timedelta(minutes=gold.FRAMES[s["timeframe"]].minutes)).astimezone(gold.IST).hour


def by_hours(trades: list[Trade], cost: float = SAVE_COST) -> list[dict]:
    """Trades grouped by the IST time of the signal, in 3-hour blocks."""
    rows = []
    for h in range(0, 24, BLOCK):
        v = [t for t in trades if h <= _ist_hour(t.signal) < h + BLOCK]
        rows.append({"from": f"{h:02d}:00", "to": f"{(h + BLOCK) % 24:02d}:00", "n": len(v),
                     "ahead": round(sum(t.r > 0 for t in v) / len(v), 3) if v else None,
                     "r": round(sum(t.net(cost) for t in v) / len(v), 3) if v else None})
    return rows


def frame_result(trades: list[Trade], cost: float = SAVE_COST) -> dict:
    n = len(trades)
    return {"n": n, "ahead": round(sum(t.r > 0 for t in trades) / n, 3) if n else None,
            "r0": round(sum(t.r for t in trades) / n, 3) if n else None,
            "r": round(sum(t.net(cost) for t in trades) / n, 3) if n else None,
            "hours": by_hours(trades, cost)}


def summary(trades: list[Trade]) -> list[str]:
    if not trades:
        return ["no signals"]
    n = len(trades)
    out = [f"{n} signals, {sum(t.r > 0 for t in trades) / n:.0%} closed ahead before costs"]
    for cost in COSTS:
        net = [t.net(cost) for t in trades]
        out.append(f"  cost {cost:>3} points: {sum(net) / n:+.2f}R a trade, {sum(net):+.1f}R in all")
    groups: dict[str, list[Trade]] = defaultdict(list)
    for t in trades:
        groups[f"setup {t.signal['setup']}"].append(t)
        groups[f"confidence {t.signal['confidence']}"].append(t)
        groups[f"result {t.result}"].append(t)
    for k in sorted(groups):
        v = groups[k]
        out.append(f"  {k:32} {len(v):4}  {sum(t.net(1.0) for t in v) / len(v):+.2f}R a trade at 1 point")
    return out


def candles(key: str, interval: str, now: datetime, cache: str | None) -> list[Candle]:
    path = os.path.join(cache, f"xauusd-{interval}.json") if cache else None
    if path and os.path.exists(path):
        data = json.load(open(path))
    else:
        r = requests.get(gold.URL, params={"symbol": gold.SYMBOL, "interval": interval, "outputsize": 5000, "timezone": "UTC",
                                           "apikey": key}, timeout=60)
        data = r.json()
        if path:
            os.makedirs(cache, exist_ok=True)
            with open(path, "w") as f:
                json.dump(data, f)
    return gold.parse(data, interval, now)


def _user_id() -> str:
    """The desk's user, found by the sign-in email the way deploy/sprite/run-worker.sh finds it."""
    import psycopg

    with psycopg.connect(os.environ["DATABASE_URL"], connect_timeout=10) as c:
        row = c.execute("select id::text from auth.users where lower(email) = lower(%s)", (os.environ["ALLOWED_EMAIL"],)).fetchone()
    if not row:
        raise SystemExit("no Supabase user with ALLOWED_EMAIL: set DESK_USER_ID")
    return row[0]


def main() -> int:
    from .main import active

    ap = argparse.ArgumentParser()
    ap.add_argument("--cache", help="folder to keep the candles in and reuse")
    ap.add_argument("--all-hours", action="store_true", help="include hours when the worker is asleep")
    ap.add_argument("--save", action="store_true", help="store the per-timeframe results for the Gold page")
    args = ap.parse_args()
    now = datetime.now(timezone.utc)
    key = os.environ.get("TWELVE_DATA_API_KEY", "")
    c5, c15 = candles(key, "5min", now, args.cache), candles(key, "15min", now, args.cache)
    awake = None if args.all_hours else active
    saved = {"at": now.isoformat(), "cost": SAVE_COST, "frames": {}}
    for tf, f in gold.FRAMES.items():
        sig, filt, settle = frame_candles(tf, c5, c15, now)
        if len(sig) < 30:
            print(f"\n{f.label}: not enough candles")
            continue
        trades = replay_frame(f, sig, filt, settle, awake)
        print(f"\n{f.label}: {sig[0].at:%Y-%m-%d} to {sig[-1].at:%Y-%m-%d} UTC")
        print("\n".join(summary(trades)))
        for row in by_hours(trades):
            if row["n"]:
                print(f"  IST {row['from']}-{row['to']} {row['n']:4}  {row['r']:+.2f}R a trade at {SAVE_COST:g} point")
        saved["frames"][tf] = {**frame_result(trades), "from": sig[0].at.isoformat(), "to": sig[-1].at.isoformat()}
    if args.save:
        from .db import DeskDB
        db = DeskDB(os.environ["DATABASE_URL"], os.environ.get("DESK_USER_ID") or _user_id())
        db.save_gold_backtest(saved)
        db.commit()
        print("\nsaved for the Gold page")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
