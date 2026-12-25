"""Replays the live Bitcoin rules (btc.read) over years of Binance's public BTC/USDT candles.

    python -m desk_worker.btc_backtest --cache DIR                     # 2023 to the last full month
    python -m desk_worker.btc_backtest --cache DIR --from 2026-01      # a shorter stretch

Binance stands in for the broker: its archive goes back years, and Bitcoin trades within a few dollars everywhere.
Entries are at the next 5-minute open and exits follow the ladder on 5-minute candles, the stop first when a candle
touches both. One trade at a time per timeframe, as live. Costs are a share of the price, for the spread and
slippage together: 4 bps is $20 at $50,000. The release calendar is not replayed.
"""

from __future__ import annotations

import argparse
import bisect
import csv
import io
import os
import zipfile
from concurrent.futures import ProcessPoolExecutor, ThreadPoolExecutor
from datetime import date, datetime, timedelta, timezone

import requests

from . import btc, gold
from .gold import Candle

ARCHIVE = "https://data.binance.vision/data/spot/monthly/klines/BTCUSDT/5m/BTCUSDT-5m-{}.zip"
COSTS = (0, 2, 4, 8)  # bps, round trip


def months(start: str, end: date) -> list[str]:
    y, m = map(int, start.split("-"))
    out = []
    while (y, m) < (end.year, end.month):
        out.append(f"{y}-{m:02d}")
        y, m = (y, m + 1) if m < 12 else (y + 1, 1)
    return out


def load(cache: str, month: str) -> list[Candle]:
    path = os.path.join(cache, f"{month}.zip")
    if not os.path.exists(path):
        r = requests.get(ARCHIVE.format(month), timeout=60)
        r.raise_for_status()
        with open(path, "wb") as f:
            f.write(r.content)
    out = []
    with zipfile.ZipFile(path) as z:
        for v in csv.reader(io.TextIOWrapper(z.open(z.namelist()[0]))):
            if v[0].isdigit():
                t = int(v[0])
                t //= 1_000_000 if t > 10**14 else 1000  # microseconds since 2025
                out.append(Candle(datetime.fromtimestamp(t, timezone.utc), *map(float, v[1:5])))
    return out


def replay(tf: str, c5: list[Candle]) -> list[tuple[int, str, float, float]]:
    """(year, side, R before costs, entry / risk) per trade."""
    f, end = btc.FRAMES[tf], c5[-1].at + timedelta(minutes=5)
    cs = c5 if f.minutes == 5 else gold.aggregate(c5, f.minutes, end)
    above = gold.aggregate(c5, btc.MINUTES[f.above], end)
    closes = [c.at + timedelta(minutes=btc.MINUTES[f.above]) for c in above]
    times = [c.at for c in c5]
    out, free = [], cs[0].at
    for i in range(btc.COUNT, len(cs)):
        now = cs[i].at + timedelta(minutes=f.minutes)
        if now < free or btc.broke(cs[i - btc.LOOKBACK:i + 1]) is None:  # the cheap half of the rule first
            continue
        j = bisect.bisect_right(closes, now)
        _, s = btc.read(f, cs[i - btc.COUNT + 1:i + 1], above[max(0, j - btc.COUNT):j])
        if not s:
            continue
        k = bisect.bisect_left(times, now)
        if k >= len(c5):
            break
        side, entry = (1 if s["side"] == "buy" else -1), c5[k].o
        s = {**s, "entry": entry, "stop": entry - side * s["risk"], **{f"tp{n + 1}": entry + side * r * s["risk"] for n, (_, r) in enumerate(gold.LADDER)}}
        res = btc.outcome(s, c5[k:k + int(f.life / timedelta(minutes=5)) + 1], end)
        if res:
            out.append((now.year, s["side"], res[2], entry / s["risk"]))
            free = res[1] + timedelta(minutes=5)
    return out


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--cache", required=True)
    ap.add_argument("--from", dest="start", default="2023-01")
    a = ap.parse_args()
    os.makedirs(a.cache, exist_ok=True)
    with ThreadPoolExecutor(8) as pool:
        c5 = [c for part in pool.map(lambda m: load(a.cache, m), months(a.start, datetime.now(timezone.utc).date())) for c in part]
    print(f"{len(c5)} five-minute candles, {c5[0].at:%d %b %Y} to {c5[-1].at:%d %b %Y}")
    print("average R a trade at a cost of " + ", ".join(f"{c} bps" for c in COSTS))
    with ProcessPoolExecutor() as pool:
        for tf, rows in zip(btc.FRAMES, pool.map(replay, btc.FRAMES, [c5] * len(btc.FRAMES))):
            for y in [None, *sorted({r[0] for r in rows})]:
                v = [r for r in rows if y in (None, r[0])]
                net = [sum(r - c / 1e4 * inv for _, _, r, inv in v) / len(v) for c in COSTS]
                won = sum(r - 4e-4 * inv > 0 for _, _, r, inv in v) / len(v)
                print(f"  {tf:6}{y or 'all':>5} {len(v):5} trades, {won:.0%} ahead  " + "  ".join(f"{n:+.3f}" for n in net))


if __name__ == "__main__":
    main()
