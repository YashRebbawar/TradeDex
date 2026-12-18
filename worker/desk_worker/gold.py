"""Gold (XAU/USD) scalping signals from Twelve Data candles, following the xauusd-trading skill's rules.

The skill is written for an LLM reading charts by eye. This is a fixed, testable reading of the same rules:
structure first (5-minute swing highs and lows), a candle that confirms, indicators as context, the
15-minute trend as a filter, and the skill's hard no-trade gates. It reads data and writes signals; it never
places an order. A signal is a pattern match with a stop and targets, not a forecast.

Twelve Data's free plan allows 800 credits a day (reset at 00:00 UTC) and 8 a minute. One candle request
is one credit. The worker asks for 5-minute candles after each 5-minute close and 15-minute candles after
each 15-minute close (16 credits an hour at most), keeps its own count, stops at the daily cap set on the
Gold page, and halves its pace when the rest of the day would not fit in what is left.
"""

from __future__ import annotations

import math
import time as clock
from dataclasses import dataclass, field
from datetime import date, datetime, time, timedelta, timezone

import requests

from .trade_builder import NY

URL = "https://api.twelvedata.com/time_series"
SYMBOL = "XAU/USD"
FREE_DAILY = 800
FREE_PER_MINUTE = 8
DEFAULT_CAP = 500  # leaves 300 a day for using the skill by hand with the same key

# The skill's numbers (points are dollars on XAU/USD).
BASE_RISK = 5.0
MAX_RISK = 8.0
ATR5_MAX = 8.0
ATR15_MAX = 20.0
SPREAD = 3.0  # spread plus slippage the skill tells you to expect
NEAR_LEVEL = 2.0
SWEEP_MIN, SWEEP_MAX = 3.0, 10.0
SIGNAL_LIFE = timedelta(hours=4)  # long enough for the third target (4R)
# Exit ladder (from the metals desk skill): share of the position closed at each target, and its distance in R.
LADDER = ((0.4, 1.5), (0.3, 2.5), (0.3, 4.0))
SPIKE = 3.0  # a 5-minute candle this many ATRs long means spreads are blown out

SETTLE = timedelta(seconds=20)  # wait this long after a candle closes before asking for it

ROLLOVER = (time(21, 0), time(22, 0))  # UTC, hard gate
US_DATA = (time(8, 25), time(8, 45))  # New York: CPI, NFP, PCE, PPI and most US data land at 08:30
SESSIONS = [  # UTC
    ((time(13, 0), time(17, 0)), "London-New York overlap", "best"),
    ((time(8, 0), time(13, 0)), "London", "ok"),
    ((time(17, 0), time(21, 0)), "New York", "ok"),
]


@dataclass(frozen=True)
class Candle:
    at: datetime  # open time, UTC
    o: float
    h: float
    l: float  # noqa: E741
    c: float


class GoldApiError(Exception):
    def __init__(self, message: str, out_of_credits: bool = False):
        super().__init__(message)
        self.out_of_credits = out_of_credits


# Market hours -----------------------------------------------------------------------------------

def gold_open(now: datetime) -> bool:
    """Spot gold trades Sunday 18:00 to Friday 17:00 New York time, with a daily break from 17:00 to 18:00."""
    ny = now.astimezone(NY)
    wd, t = ny.weekday(), ny.time()
    if wd == 5:
        return False
    if wd == 6:
        return t >= time(18, 0)
    if wd == 4:
        return t < time(17, 0)
    return not (time(17, 0) <= t < time(18, 0))


def session(now: datetime) -> tuple[str, str]:
    t = now.astimezone(timezone.utc).time()
    for (a, b), name, quality in SESSIONS:
        if a <= t < b:
            return name, quality
    return "Asian", "thin"


# Credits ----------------------------------------------------------------------------------------

@dataclass
class Credits:
    day: date  # UTC: Twelve Data resets the daily count at midnight UTC
    used: int
    cap: int
    exhausted_until: datetime | None = None

    def roll(self, now: datetime) -> None:
        today = now.astimezone(timezone.utc).date()
        if today != self.day:
            self.day, self.used = today, 0
        if self.exhausted_until and now >= self.exhausted_until:
            self.exhausted_until = None

    def left(self) -> int:
        return max(0, min(self.cap, FREE_DAILY) - self.used)


def next_reset(now: datetime) -> datetime:
    d = now.astimezone(timezone.utc).date() + timedelta(days=1)
    return datetime.combine(d, time(0, 0), timezone.utc)


def hours_to_reset(now: datetime) -> float:
    return (next_reset(now) - now).total_seconds() / 3600


def pace(credits: Credits, now: datetime, open_hours_left: float | None = None) -> int:
    """How many 5-minute steps between requests: 1 normally, 2 when the full pace would run out before the
    reset, 0 when nothing is left (stop until the reset). Full pace costs 16 credits an hour."""
    if credits.exhausted_until or credits.left() <= 0:
        return 0
    hours = hours_to_reset(now) if open_hours_left is None else open_hours_left
    return 1 if credits.left() >= math.ceil(hours * 16) else 2


def floor_to(now: datetime, minutes: int) -> datetime:
    now = now.astimezone(timezone.utc)
    return now.replace(minute=now.minute - now.minute % minutes, second=0, microsecond=0)


def due(now: datetime, last: datetime | None, minutes: int) -> bool:
    """A new candle of this size has closed (and settled) since the last request."""
    close = floor_to(now, minutes)
    if now - close < SETTLE:
        close -= timedelta(minutes=minutes)
    return last is None or last < close + SETTLE


class TwelveData:
    def __init__(self, key: str):
        self.key = key
        self.s = requests.Session()
        self.s.headers.update({"User-Agent": "day-trading-desk-worker"})
        self.calls: list[float] = []

    def candles(self, interval: str, count: int, now: datetime) -> list[Candle]:
        """Closed candles, oldest first. One credit. The candle still forming is dropped."""
        recent = [t for t in self.calls if clock.monotonic() - t < 60]
        if len(recent) >= FREE_PER_MINUTE:
            raise GoldApiError("Twelve Data per-minute limit reached; skipped this minute")
        self.calls = recent + [clock.monotonic()]
        r = self.s.get(URL, params={"symbol": SYMBOL, "interval": interval, "outputsize": count + 1,
                                    "timezone": "UTC", "apikey": self.key}, timeout=15)
        try:
            data = r.json()
        except ValueError:
            raise GoldApiError(f"Twelve Data answered {r.status_code} without JSON") from None
        return parse(data, interval, now)


def parse(data: dict, interval: str, now: datetime) -> list[Candle]:
    if data.get("status") == "error" or "values" not in data:
        code = data.get("code")
        msg = str(data.get("message", "no candles returned"))[:200]
        raise GoldApiError(f"Twelve Data {code}: {msg}", out_of_credits=code == 429 and "minute" not in msg.lower())
    step = timedelta(minutes=int(interval.removesuffix("min")))
    out = []
    for v in data["values"]:
        at = datetime.fromisoformat(v["datetime"]).replace(tzinfo=timezone.utc)
        if at + step <= now:
            out.append(Candle(at, float(v["open"]), float(v["high"]), float(v["low"]), float(v["close"])))
    return sorted(out, key=lambda c: c.at)


# Indicators -------------------------------------------------------------------------------------

def ema(values: list[float], n: int) -> float | None:
    if len(values) < n:
        return None
    k = 2 / (n + 1)
    e = sum(values[:n]) / n
    for v in values[n:]:
        e = v * k + e * (1 - k)
    return e


def atr(cs: list[Candle], n: int = 14) -> float | None:
    if len(cs) <= n:
        return None
    trs = [max(c.h - c.l, abs(c.h - p.c), abs(c.l - p.c)) for p, c in zip(cs, cs[1:])]
    a = sum(trs[:n]) / n
    for tr in trs[n:]:
        a = (a * (n - 1) + tr) / n
    return a


def rsi(cs: list[Candle], n: int = 14) -> float | None:
    if len(cs) <= n:
        return None
    ch = [c.c - p.c for p, c in zip(cs, cs[1:])]
    g = sum(max(x, 0) for x in ch[:n]) / n
    lo = sum(max(-x, 0) for x in ch[:n]) / n
    for x in ch[n:]:
        g = (g * (n - 1) + max(x, 0)) / n
        lo = (lo * (n - 1) + max(-x, 0)) / n
    return 100.0 if lo == 0 else 100 - 100 / (1 + g / lo)


def stoch_k(cs: list[Candle], n: int = 14, smooth: int = 3) -> float | None:
    if len(cs) < n + smooth - 1:
        return None
    raw = []
    for i in range(len(cs) - smooth, len(cs)):
        w = cs[i - n + 1:i + 1]
        hi, lo = max(c.h for c in w), min(c.l for c in w)
        raw.append(50.0 if hi == lo else 100 * (cs[i].c - lo) / (hi - lo))
    return sum(raw) / smooth


def cci(cs: list[Candle], n: int = 20) -> float | None:
    if len(cs) < n:
        return None
    tp = [(c.h + c.l + c.c) / 3 for c in cs[-n:]]
    m = sum(tp) / n
    md = sum(abs(x - m) for x in tp) / n
    return 0.0 if md == 0 else (tp[-1] - m) / (0.015 * md)


def trend(cs: list[Candle]) -> str:
    closes = [c.c for c in cs]
    e5, e10, e20 = ema(closes, 5), ema(closes, 10), ema(closes, 20)
    if None in (e5, e10, e20):
        return "unknown"
    if e5 > e10 > e20 and closes[-1] > e20:
        return "up"
    if e5 < e10 < e20 and closes[-1] < e20:
        return "down"
    return "flat"


def swings(cs: list[Candle], side: int = 2) -> tuple[list[float], list[float]]:
    """Swing highs and lows: a bar higher (lower) than the `side` bars on each side of it."""
    highs, lows = [], []
    for i in range(side, len(cs) - side):
        w = cs[i - side:i + side + 1]
        if cs[i].h == max(c.h for c in w):
            highs.append(cs[i].h)
        if cs[i].l == min(c.l for c in w):
            lows.append(cs[i].l)
    return highs, lows


# The reading ------------------------------------------------------------------------------------

@dataclass
class Reading:
    at: datetime
    price: float | None
    state: str  # signal, watching, neutral, no-trade, closed
    reason: str
    session: str = ""
    trend15: str = "unknown"
    support: float | None = None
    resistance: float | None = None
    indicators: dict = field(default_factory=dict)
    gates: list[dict] = field(default_factory=list)
    signal: dict | None = None


def r2(x: float | None) -> float | None:
    return None if x is None else round(x, 2)


def spread_window(now: datetime) -> str | None:
    """Times when gold spreads reliably widen. Twelve Data's free plan has no bid or ask for XAU/USD, so the
    desk cannot measure the spread; it blocks entries in these windows instead."""
    ny = now.astimezone(NY)
    wd, t = ny.weekday(), ny.time()
    if wd == 6 and time(18, 0) <= t < time(19, 0):
        return "first hour after the Sunday open"
    if wd == 4 and time(16, 45) <= t < time(17, 0):
        return "last 15 minutes before the Friday close"
    if wd in (0, 1, 2, 3) and time(18, 0) <= t < time(18, 15):
        return "first 15 minutes after the daily reopen"
    return None


def gates(now: datetime, a5: float | None, a15: float | None, last5: Candle | None) -> list[dict]:
    utc, ny = now.astimezone(timezone.utc), now.astimezone(NY)
    name, quality = session(now)
    stale = last5 is None or now - (last5.at + timedelta(minutes=5)) > timedelta(minutes=15)
    window = spread_window(now)
    rng = (last5.h - last5.l) if last5 else None
    spike = rng is not None and a5 is not None and a5 > 0 and rng >= SPIKE * a5
    spread_detail = (f"{window}: spreads usually widen" if window
                     else f"last candle {rng:.1f} points, {rng / a5:.1f}x ATR: a spike widens spreads" if spike
                     else "estimated: no wide-spread window and no spike (the free data has no bid/ask)")
    return [
        {"name": "5-minute ATR at most 8", "hard": True, "ok": a5 is not None and a5 <= ATR5_MAX,
         "detail": f"ATR {a5:.2f}" if a5 is not None else "not enough candles"},
        {"name": "15-minute ATR at most 20", "hard": True, "ok": a15 is not None and a15 <= ATR15_MAX,
         "detail": f"ATR {a15:.2f}" if a15 is not None else "not enough candles"},
        {"name": "Outside rollover (21:00-22:00 UTC)", "hard": True, "ok": not (ROLLOVER[0] <= utc.time() < ROLLOVER[1]),
         "detail": "stop hunts are common in the rollover hour"},
        {"name": "Outside the 08:30 New York data release", "hard": True,
         "ok": not (ny.weekday() < 5 and US_DATA[0] <= ny.time() < US_DATA[1]),
         "detail": "CPI, payrolls, PCE and PPI land at 08:30 ET; check the calendar for FOMC days"},
        {"name": "Fresh candles", "hard": True, "ok": not stale,
         "detail": "last 5-minute close " + (last5.at + timedelta(minutes=5)).strftime("%H:%M UTC") if last5 else "none"},
        {"name": "Spread not likely wide", "hard": True, "ok": not (window or spike), "detail": spread_detail},
        {"name": "Liquid session", "hard": False, "ok": quality != "thin", "detail": f"{name} session"},
    ]


def _levels(price: float, cs: list[Candle]) -> tuple[float | None, float | None]:
    highs, lows = swings(cs[-32:])
    below = [x for x in lows if x <= price]
    above = [x for x in highs if x >= price]
    return (max(below) if below else None), (min(above) if above else None)


def _setup(c5: list[Candle], k: float | None, support: float | None, resistance: float | None) -> dict | None:
    """The last closed 5-minute candle against structure from the candles before it."""
    last, prior = c5[-1], c5[:-1]
    highs, lows = swings(prior[-31:])
    rng = last.h - last.l
    if rng <= 0:
        return None
    lower_wick = min(last.o, last.c) - last.l
    upper_wick = last.h - max(last.o, last.c)
    swing_low = min(lows[-3:]) if lows else None
    swing_high = max(highs[-3:]) if highs else None

    # Stop-hunt reversal: a wick sweeps the recent swing by 3-10 points and the candle closes back inside.
    if swing_low is not None and SWEEP_MIN <= swing_low - last.l <= SWEEP_MAX and last.c > swing_low and (k is None or k < 20):
        return {"side": "buy", "setup": "Stop-hunt reversal", "level": swing_low, "wick": last.l,
                "why": f"swept the swing low {swing_low:.2f} by {swing_low - last.l:.1f} and closed back above it"}
    if swing_high is not None and SWEEP_MIN <= last.h - swing_high <= SWEEP_MAX and last.c < swing_high and (k is None or k > 80):
        return {"side": "sell", "setup": "Stop-hunt reversal", "level": swing_high, "wick": last.h,
                "why": f"swept the swing high {swing_high:.2f} by {last.h - swing_high:.1f} and closed back below it"}
    # Support bounce / resistance rejection: tagged the level and left a rejection wick.
    if support is not None and last.l <= support + 1.0 and lower_wick >= 0.5 * rng and last.c >= last.l + 0.5 * rng:
        return {"side": "buy", "setup": "Support bounce", "level": support, "wick": last.l,
                "why": f"tested support {support:.2f} and left a lower wick of {lower_wick:.1f}"}
    if resistance is not None and last.h >= resistance - 1.0 and upper_wick >= 0.5 * rng and last.c <= last.h - 0.5 * rng:
        return {"side": "sell", "setup": "Resistance rejection", "level": resistance, "wick": last.h,
                "why": f"tested resistance {resistance:.2f} and left an upper wick of {upper_wick:.1f}"}
    return None


def read(now: datetime, c5: list[Candle], c15: list[Candle]) -> Reading:
    """Applies the skill's framework to the latest closed candles."""
    if not gold_open(now):
        return Reading(now, c5[-1].c if c5 else None, "closed", "Gold is closed (Friday 17:00 to Sunday 18:00 New York, and 17:00-18:00 daily)")
    if len(c5) < 30 or len(c15) < 21:
        return Reading(now, c5[-1].c if c5 else None, "no-trade", "Not enough candles yet")
    last = c5[-1]
    price = last.c
    a5, a15 = atr(c5), atr(c15)
    k = stoch_k(c5)
    ind = {"atr5": r2(a5), "atr15": r2(a15), "rsi5": r2(rsi(c5)), "rsi15": r2(rsi(c15)), "stoch5": r2(k), "cci5": r2(cci(c5)),
           "ema20_5": r2(ema([c.c for c in c5], 20)), "ema20_15": r2(ema([c.c for c in c15], 20))}
    t15 = trend(c15)
    support, resistance = _levels(price, c5[:-1])
    g = gates(now, a5, a15, last)
    rd = Reading(now, price, "neutral", "", session(now)[0], t15, r2(support), r2(resistance), ind, g)
    failed = [x for x in g if x["hard"] and not x["ok"]]
    if failed:
        rd.state, rd.reason = "no-trade", "; ".join(f"{x['name']} ({x['detail']})" for x in failed)
        return rd

    s = _setup(c5, k, support, resistance)
    if s is not None:
        side = 1 if s["side"] == "buy" else -1
        with_trend = (t15 == "up" and side > 0) or (t15 == "down" and side < 0)
        if not with_trend and not (s["setup"] == "Stop-hunt reversal" and t15 == "flat"):
            rd.state = "watching"
            rd.reason = f"{s['setup']} ({s['why']}), but the 15-minute trend is {t15}: the skill takes 5-minute signals only with it"
            return rd
        entry = price
        behind = abs(entry - s["wick"]) + 1.0  # a point beyond the wick
        risk = max(BASE_RISK, behind)
        if risk > MAX_RISK:
            rd.state = "watching"
            rd.reason = f"{s['setup']}, but a stop behind the wick needs {risk:.1f} points (more than {MAX_RISK:.0f})"
            return rd
        rsi5 = ind["rsi5"]
        checks = [
            {"check": "Price at a clear level", "ok": True},
            {"check": "5-minute ATR at most 8", "ok": True},
            {"check": "Candle confirms", "ok": True},
            {"check": "15-minute trend agrees", "ok": with_trend},
            {"check": "Stop behind structure", "ok": behind <= risk},
            {"check": "Momentum not stretched against it", "ok": rsi5 is None or (rsi5 < 70 if side > 0 else rsi5 > 30)},
        ]
        misses = sum(not c["ok"] for c in checks)
        thin = session(now)[1] == "thin"
        confidence = "High" if misses == 0 and not thin else "Medium" if misses <= 1 else "Low"
        rd.state = "signal"
        rd.reason = f"{s['setup']}: {s['why']}"
        tp = [round(entry + side * r * risk, 2) for _, r in LADDER]
        rd.signal = {
            "candle_at": last.at, "side": s["side"], "setup": s["setup"], "entry": round(entry, 2),
            "stop": round(entry - side * risk, 2), "tp1": tp[0], "tp2": tp[1], "tp3": tp[2],
            "risk": round(risk, 2), "confidence": confidence, "checklist": checks,
            "reasoning": f"{s['setup']} on the 5-minute chart: price {s['why']}. 15-minute trend {t15}. "
                         f"Exits: close 40% at 1.5R and move the stop to entry, 30% at 2.5R and move the stop to the first "
                         f"target, the last 30% at 4R. Costs: about {SPREAD:.0f} points of spread and slippage on top of the "
                         f"{risk:.1f}-point stop. Check the economic calendar first.",
        }
        return rd

    near = [x for x in (support, resistance) if x is not None and abs(price - x) <= NEAR_LEVEL]
    extreme = k is not None and (k < 10 or k > 90)
    if near or extreme:
        rd.state = "watching"
        bits = [f"price {price:.2f} is within {NEAR_LEVEL:.0f} points of {near[0]:.2f}"] if near else []
        bits += [f"Stochastic K {k:.0f} is extreme"] if extreme else []
        rd.reason = "; ".join(bits) + ": waiting for a rejection candle"
    else:
        rd.reason = "Price is between levels: the skill's default is no trade"
    return rd


def _hit(side: int, c: Candle, level: float, favour: bool) -> bool:
    """Did the candle reach the level: in the trade's favour (a target) or against it (a stop)?"""
    if favour:
        return c.h >= level if side > 0 else c.l <= level
    return c.l <= level if side > 0 else c.h >= level


def ladder_r(reached: int, rest_r: float) -> float:
    """Result in R: the shares closed at the targets reached, the rest closed at `rest_r`."""
    done = sum(share * r for share, r in LADDER[:reached])
    left = sum(share for share, _ in LADDER[reached:])
    return round(done + left * rest_r, 3)


def outcome(sig: dict, after: list[Candle], now: datetime) -> tuple[str, datetime, float] | None:
    """Follows the exit ladder through the later candles: (result, when, R).

    Before the first target the stop is the original one (-1R). After it the stop moves to entry, after the
    second to the first target. A candle touching both a target and the stop counts as the stop. A signal still
    open after four hours is closed at the last candle's close ("expired"). Signals saved before the ladder
    (no third target) keep the old two-target rule."""
    if sig.get("tp3") is None:
        return _outcome_v1(sig, after, now)
    side = 1 if sig["side"] == "buy" else -1
    entry, risk = sig["entry"], abs(sig["entry"] - sig["stop"])
    targets = [sig["tp1"], sig["tp2"], sig["tp3"]]
    stops = [sig["stop"], entry, sig["tp1"]]
    names = ["stop", "tp1", "tp2"]
    reached, last = 0, None
    for c in after:
        if c.at <= sig["candle_at"]:
            continue
        last = c
        if _hit(side, c, stops[reached], favour=False):
            rest = (stops[reached] - entry) * side / risk
            return names[reached], c.at, ladder_r(reached, rest)
        while reached < 3 and _hit(side, c, targets[reached], favour=True):
            reached += 1
        if reached == 3:
            return "tp3", c.at, ladder_r(3, 0)
    if now - sig["candle_at"] >= SIGNAL_LIFE:
        rest = ((last.c - entry) * side / risk) if last else 0.0
        return "expired", now, ladder_r(reached, rest)
    return None


def _outcome_v1(sig: dict, after: list[Candle], now: datetime) -> tuple[str, datetime, float] | None:
    side = 1 if sig["side"] == "buy" else -1
    hit1 = None
    for c in after:
        if c.at <= sig["candle_at"]:
            continue
        if hit1 is None:
            if _hit(side, c, sig["stop"], favour=False):
                return "stop", c.at, -1.0
            if _hit(side, c, sig["tp1"], favour=True):
                hit1 = c.at
                if _hit(side, c, sig["tp2"], favour=True):
                    return "tp2", c.at, 2.0
            continue
        if _hit(side, c, sig["entry"], favour=False):
            return "tp1", hit1, 1.0
        if _hit(side, c, sig["tp2"], favour=True):
            return "tp2", c.at, 2.0
    if now - sig["candle_at"] >= SIGNAL_LIFE:
        return ("tp1", hit1, 1.0) if hit1 else ("expired", now, 0.0)
    return None
