"""Bitcoin (BTC/USD) signals from the MT5 broker's own candles, around the clock.

One setup, a break of structure with the trend: a candle closes beyond the highest high (or lowest low) of the
20 candles before it, and the timeframe above it trends the same way (EMA 5 > 10 > 20 with price above, or the
mirror). On 5 and 15 minutes that trend must also be strong (ADX 25 or more). The stop is 2 ATR away and the exit
ladder is gold's: 40% at 1.5R, 30% at 2.5R, 30% at 4R.

Where the pieces come from: ict-smart-money (break of structure on a candle close), market-regime-classifier (ADX,
aligned averages), risk-and-portfolio (ATR stop, limits), risk-calendar-trade-filter (no entries around top US
releases). Why this setup and not bounces from support: `btc_backtest` tried both on 2023-2025 and kept the better
one, then checked it on 2026. Results are in the README. Only the 1-hour and 4-hour versions came out ahead after
costs, and not by enough to rule out luck.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timedelta, timezone

from . import gold, mt5
from . import paper as papermod
from .events import Macro, release_gate
from .gold import Candle

SETUP = "Breakout"
LOOKBACK = 20
STOP_ATR = 2.0
SPIKE = 3.0  # a candle this many ATRs long is a spike, not a breakout to chase
COUNT = 400  # candles asked for per timeframe: enough for the averages to settle
MIN_CANDLES = 100
COINS = 0.01  # BTC in the paper account's 0.01 lot
LATE = timedelta(minutes=4)  # a close that could not be read by then is let go


@dataclass(frozen=True)
class Frame:
    key: str
    minutes: int
    label: str
    above: str  # the timeframe that gives the trend
    above_label: str
    min_adx: float
    life: timedelta


FRAMES = {
    "5min": Frame("5min", 5, "5-minute", "15min", "15-minute", 25, timedelta(hours=4)),
    "15min": Frame("15min", 15, "15-minute", "1h", "1-hour", 25, timedelta(hours=12)),
    "1h": Frame("1h", 60, "1-hour", "4h", "4-hour", 0, timedelta(hours=48)),
    "4h": Frame("4h", 240, "4-hour", "1day", "daily", 0, timedelta(hours=192)),
}
MINUTES = {**{k: f.minutes for k, f in FRAMES.items()}, "1day": 1440}

MARKET = mt5.Market("btc", "BTCUSD", {k: f.life for k, f in FRAMES.items()}, spread_share=0.15, max_risk_share=0.04,
                    frame_losses={"5min": 2})


class NotReady(Exception):
    """The candle that has just closed is not in the broker's answer yet."""


# Indicators, over the whole list (Wilder's smoothing) --------------------------------------------

def _wilder(values: list[float], n: int = 14) -> list[float]:
    out, v = [], values[0]
    for x in values:
        v += (x - v) / n
        out.append(v)
    return out


def atrs(cs: list[Candle]) -> list[float]:
    tr = [cs[0].h - cs[0].l] + [max(c.h - c.l, abs(c.h - p.c), abs(c.l - p.c)) for p, c in zip(cs, cs[1:])]
    return _wilder(tr)


def adx(cs: list[Candle]) -> float:
    up = [0.0] + [c.h - p.h for p, c in zip(cs, cs[1:])]
    dn = [0.0] + [p.l - c.l for p, c in zip(cs, cs[1:])]
    a = atrs(cs)
    plus = _wilder([u if u > d and u > 0 else 0.0 for u, d in zip(up, dn)])
    minus = _wilder([d if d > u and d > 0 else 0.0 for u, d in zip(up, dn)])
    dx = [100 * abs(p / t - m / t) / max(p / t + m / t, 1e-9) if t > 0 else 0.0 for p, m, t in zip(plus, minus, a)]
    return _wilder(dx)[-1]


def trend(cs: list[Candle]) -> str:
    c = [x.c for x in cs]

    def ema(n: int) -> float:
        a, v = 2 / (n + 1), c[0]
        for x in c:
            v += a * (x - v)
        return v
    e5, e10, e20 = ema(5), ema(10), ema(20)
    if e5 > e10 > e20 and c[-1] > e20:
        return "up"
    if e5 < e10 < e20 and c[-1] < e20:
        return "down"
    return "flat"


# The rule ---------------------------------------------------------------------------------------

def broke(cs: list[Candle]) -> str | None:
    """'up' or 'down' when the last candle closed beyond the 20 before it."""
    last, before = cs[-1], cs[-1 - LOOKBACK:-1]
    if last.c > max(c.h for c in before):
        return "up"
    if last.c < min(c.l for c in before):
        return "down"
    return None


def read(f: Frame, cs: list[Candle], above: list[Candle], gate: dict | None = None, spread: float = 0.0) -> tuple[dict, dict | None]:
    """(what the timeframe shows now, the signal of its last closed candle or None)."""
    if len(cs) < MIN_CANDLES or len(above) < 60:
        return {"state": "waiting", "reason": "Not enough candles from the broker yet."}, None
    last, side = cs[-1], broke(cs)
    atr = atrs(cs[:-1])[-1]  # before the candle, so a spike does not widen its own measure
    t, strength = trend(above), adx(above)
    before = cs[-1 - LOOKBACK:-1]
    hi, lo = max(c.h for c in cs[-LOOKBACK:]), min(c.l for c in cs[-LOOKBACK:])
    view = {"state": "watching", "at": last.at.isoformat(), "price": round(last.c, 2), "trend": t, "adx": round(strength, 1),
            "atr": round(atr, 2), "high": round(hi, 2), "low": round(lo, 2)}
    if side is None:
        view["reason"] = (f"The {f.above_label} trend is {t}. " + (f"Waiting for a close above {hi:,.0f}." if t == "up" else
                          f"Waiting for a close below {lo:,.0f}." if t == "down" else "No clear direction, so no trade."))
        return view, None
    why = None
    if t != side:
        why = f"the {f.above_label} trend is {t}"
    elif strength < f.min_adx:
        why = f"the {f.above_label} trend is weak (ADX {strength:.0f}, needs {f.min_adx:.0f})"
    elif last.h - last.l >= SPIKE * atr:
        why = "the candle was a spike, too late to follow"
    elif gate and not gate["ok"]:
        why = gate["detail"]
    if why:
        view["reason"] = f"Broke {side}, but {why}: no trade."
        return view, None
    s = 1 if side == "up" else -1
    risk = STOP_ATR * atr
    level = max(c.h for c in before) if s > 0 else min(c.l for c in before)
    tp = [round(last.c + s * r * risk, 2) for _, r in gold.LADDER]
    view.update(state="signal", reason=f"Closed {'above' if s > 0 else 'below'} {level:,.0f} with the {f.above_label} trend.")
    return view, {
        "candle_at": last.at, "timeframe": f.key, "side": "buy" if s > 0 else "sell", "setup": SETUP, "entry": round(last.c, 2),
        "stop": round(last.c - s * risk, 2), "tp1": tp[0], "tp2": tp[1], "tp3": tp[2], "risk": round(risk, 2), "spread": round(spread, 2),
        "reasoning": f"The {f.label} candle closed {'above the highest' if s > 0 else 'below the lowest'} price of the last {LOOKBACK} candles "
                     f"({level:,.0f}), and the {f.above_label} trend is {t} (ADX {strength:.0f}). Stop 2 ATR away.",
    }


def outcome(sig: dict, after: list[Candle], now: datetime) -> tuple[str, datetime, float] | None:
    return gold.outcome(sig, after, now, frame=FRAMES[sig["timeframe"]])


def lesson(sig: dict, result: str, r: float, best_r: float) -> tuple[str, str]:
    """(pattern, one plain sentence) for a closed paper trade."""
    name = f"{FRAMES[sig['timeframe']].label} {sig['side']}"
    if result == "stop" and best_r < 0.5:
        return "False breakout", f"This {name} never got going: price turned straight back after breaking out."
    if result == "stop":
        return "Turned back", f"This {name} got {best_r:.1f}x its risk ahead, short of the first target (1.5x), then turned back to the stop."
    if result == "expired":
        return "Ran out of time", f"This {name} reached neither its last target nor its stop in time and closed at {r:+.2f}x its risk."
    n = {"tp1": "first", "tp2": "second", "tp3": "last"}[result]
    return "Breakout worked", f"This {name} followed through to its {n} target and closed at {r:+.2f}x its risk."


def mood(days: list[Candle]) -> dict | None:
    """A daily 0-100 score for the page only: trend against the 50 and 200-day averages, distance from the year's
    high, and the last 30 days. Loosely the Bitcoin parts of the crypto-regime-analyzer skill."""
    if len(days) < 200:
        return None
    c = [d.c for d in days]
    p, d50, d200 = c[-1], sum(c[-50:]) / 50, sum(c[-200:]) / 200
    high = max(d.h for d in days[-365:])

    def clip(x: float) -> float:
        return max(0.0, min(100.0, x))
    structure = 100 * ((p > d50) + (p > d200) + (d50 > d200)) / 3
    drop, month = p / high - 1, p / c[-31] - 1
    score = round((structure + clip(100 + 200 * drop) + clip(50 + 250 * month)) / 3)
    return {"score": score, "label": "Strong" if score >= 70 else "Mixed" if score >= 40 else "Weak",
            "above50": p > d50, "above200": p > d200, "drop": round(drop, 3), "month": round(month, 3)}


# The job ----------------------------------------------------------------------------------------

class Job:
    def __init__(self) -> None:
        self.done: dict[str, datetime] = {}  # the last close handled per timeframe
        self.offset = 0  # seconds the broker's clock is ahead of UTC
        self.views: dict[str, dict] = {}

    def due(self, now: datetime) -> list[str]:
        out = []
        for tf, f in FRAMES.items():
            close = gold.floor_to(now, f.minutes)
            if self.done.get(tf) != close and gold.SETTLE <= now - close <= LATE:
                out.append(tf)
        return out


def candles(bridge: mt5.Bridge, job: Job, tf: str, now: datetime, count: int = COUNT) -> list[Candle]:
    """Closed candles, oldest first, in UTC."""
    d = bridge.call("candles", match=MARKET.match, timeframe=tf, count=count)
    # A clock ahead of UTC shows in the latest tick. A quiet market only makes the tick look older, so keep the largest.
    job.offset = max(job.offset, round((d["tick"] - now.timestamp()) / 1800) * 1800)
    step = timedelta(minutes=MINUTES[tf])
    out = [Candle(datetime.fromtimestamp(t - job.offset, timezone.utc), o, h, l, c) for t, o, h, l, c in d["candles"]]
    return [c for c in out if c.at + step <= now]


def run(db, job: Job, bridge: mt5.Bridge, now: datetime, macro: Macro | None = None) -> list[dict]:
    """Reads the timeframes whose candle has just closed, settles the open signals and saves the new ones.
    Returns the new signals, for the alerts. A timeframe that fails is tried again the next minute."""
    due = job.due(now)
    if not due:
        return []
    sym = bridge.call("symbol", match=MARKET.match)
    if MARKET.match not in sym["name"]:
        raise mt5.BridgeError(f"MT5 answered with {sym['name']}, not {MARKET.match}: restart the desk-mt5 service")
    spread = float(sym["ask"]) - float(sym["bid"])
    gate = release_gate(now, macro)
    got: dict[str, list[Candle]] = {}

    def get(tf: str) -> list[Candle]:
        if tf not in got:
            got[tf] = candles(bridge, job, tf, now)
        return got[tf]

    open_ = db.open_btc_signals()
    if open_:
        oldest = min(s["candle_at"] for s in open_)
        c5 = candles(bridge, job, "5min", now, max(COUNT, int((now - oldest) / timedelta(minutes=5)) + 5))
        got["5min"] = c5
        for s in open_:
            res = outcome(s, c5, now)
            if res:
                result, at, r = res
                entered = s["candle_at"] + timedelta(minutes=FRAMES[s["timeframe"]].minutes)
                _, best = papermod.path(s, [c for c in c5 if c.at >= entered], at, timedelta(minutes=5))
                pattern, text = lesson(s, result, r, best / s["risk"])
                db.close_btc_signal(s["id"], {"outcome": result, "at": at, "r": r, "pnl": round((r * s["risk"] - s["spread"]) * COINS, 2),
                                              "pattern": pattern, "lesson": text})
    busy = {s["timeframe"] for s in db.open_btc_signals()}
    new = []
    late = None
    for tf in due:
        f = FRAMES[tf]
        cs = get(tf)
        if not gold.is_current(cs, f.minutes, now):
            late = f"The broker has not published the latest {f.label} candle."
            continue
        view, sig = read(f, cs, get(f.above), gate, spread)
        if sig and tf in busy:
            view["reason"] += " A signal is already open, so this one is not taken."
            sig = None
        job.views[tf] = view
        if sig:
            new_id = db.save_btc_signal(sig)
            if new_id:
                new.append({**sig, "id": new_id})
        job.done[tf] = gold.floor_to(now, f.minutes)
    db.save_btc_state(now, {"price": (float(sym["ask"]) + float(sym["bid"])) / 2, "spread": spread, "frames": job.views,
                            "mood": mood(get("1day")) if "1h" in due else None}, late)
    db.commit()
    return new
