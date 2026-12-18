"""Replays the gold signal rules over past Twelve Data candles, to see how they would have done.

    python -m desk_worker.backtest              # last ~17 days of 5-minute candles: 2 credits
    python -m desk_worker.backtest --cache DIR  # keep the candles in DIR and reuse them (no credits)

Each 5-minute close is read exactly as the worker reads it live (the same 61 and 41 candles, 30 seconds after
the close) and each signal is settled with the exit ladder. The release calendar is not replayed: the fixed
08:25-08:45 New York window stands in for it. Costs are a guess, so the result is shown for several.
"""

from __future__ import annotations

import argparse
import json
import os
from collections import defaultdict
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone

import requests

from . import gold
from .gold import Candle

COSTS = (0.0, 0.5, 1.0, 1.5, 3.0)  # points per trade: spread plus slippage


@dataclass
class Trade:
    signal: dict
    result: str
    r: float

    def net(self, cost: float) -> float:
        return self.r - cost / self.signal["risk"]


def replay(c5: list[Candle], c15: list[Candle], awake=None) -> list[Trade]:
    """Signals at each close (only where `awake(t)` is true, when given), settled on the candles after them.
    Signals still open at the end are left out."""
    trades, j = [], 0
    end = c5[-1].at + timedelta(minutes=5) if c5 else None
    for i in range(29, len(c5)):  # a reading needs 30 candles; live it gets 61
        t = c5[i].at + timedelta(minutes=5, seconds=30)
        while j < len(c15) and c15[j].at + timedelta(minutes=15) <= t:
            j += 1
        if awake and not awake(t):
            continue
        s = gold.read(t, c5[max(0, i - 60):i + 1], c15[max(0, j - 41):j]).signal
        if not s:
            continue
        o = gold.outcome(s, c5[i + 1:], end)
        if o:
            trades.append(Trade(s, o[0], o[2]))
    return trades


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


def main() -> int:
    from .main import active

    ap = argparse.ArgumentParser()
    ap.add_argument("--cache", help="folder to keep the candles in and reuse")
    ap.add_argument("--all-hours", action="store_true", help="include hours when the worker is asleep")
    args = ap.parse_args()
    now = datetime.now(timezone.utc)
    key = os.environ["TWELVE_DATA_API_KEY"]
    c5, c15 = candles(key, "5min", now, args.cache), candles(key, "15min", now, args.cache)
    print(f"5-minute candles {c5[0].at:%Y-%m-%d %H:%M} to {c5[-1].at:%Y-%m-%d %H:%M} UTC")
    print("\n".join(summary(replay(c5, c15, None if args.all_hours else active))))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
