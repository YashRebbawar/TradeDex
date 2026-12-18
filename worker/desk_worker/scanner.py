"""Chart scanner: the pre-market scan of daily closes and the opening-range breakout scan.

The rules are trader-scanner's (scan.py), kept as they are: find_setups, rsi, the
usable-session check and the first 5-minute bar to CLOSE above the range high.
What changed is the data: Alpaca bars, which carry real highs and lows, so the
two-stage Yahoo fetch is one request per 100 symbols.

A scan is a list of charts that match a rule, not a list of stocks to buy.
"""

from __future__ import annotations

import csv
from dataclasses import dataclass
from datetime import date, datetime, time, timedelta
from pathlib import Path

from .trade_builder import NY

BAR_MIN = 5
OR_MINUTES = 15
MIN_DAILY_BARS = 30
MIN_PRICE = 5.0
DAILY_MIN_VOLUME = 1_000_000
OPEN = time(9, 30)
CLOSE = time(16, 0)
EARLY = time(13, 0)
DAILY_FROM = time(7, 0)  # the pre-market scan runs once a trading day from here on
NOTE = "A scan is a list of charts that match a rule, not a list of stocks to buy."

SETUPS = [
    ("breakout_20d", "20-day breakout"),
    ("bull_flag", "bull flag"),
    ("reclaim_ma20", "reclaimed 20-day average"),
    ("oversold", "oversold"),
    ("oversold_bounce", "oversold bounce"),
]

# NYSE holidays and early closes, the same lists as the web app's market clock. They are the
# fallback: use_calendar() puts Alpaca's /v2/calendar in front of them for the dates it covers.
HOLIDAYS = {
    "2026-01-01", "2026-01-19", "2026-02-16", "2026-04-03", "2026-05-25", "2026-06-19", "2026-07-03",
    "2026-09-07", "2026-11-26", "2026-12-25",
    "2027-01-01", "2027-01-18", "2027-02-15", "2027-03-26", "2027-05-31", "2027-06-18", "2027-07-05",
    "2027-09-06", "2027-11-25", "2027-12-24",
}
EARLY_CLOSE = {"2026-11-27", "2026-12-24", "2027-11-26"}


class ScanSkip(Exception):
    """No scan now, with the plain reason."""


@dataclass(frozen=True)
class Bar:
    start: datetime  # New York time, aware
    o: float
    h: float
    l: float  # noqa: E741
    c: float
    v: float


@dataclass(frozen=True)
class Name:
    symbol: str
    name: str
    sector: str


def load_universe(path: str | Path | None = None) -> dict[str, Name]:
    p = Path(path) if path else Path(__file__).with_name("data") / "universe.csv"
    with open(p, newline="") as fh:
        return {r["symbol"].strip().upper(): Name(r["symbol"].strip().upper(), r["name"].strip(), r["sector"].strip())
                for r in csv.DictReader(fh) if r.get("symbol")}


@dataclass(frozen=True)
class Calendar:
    start: date
    end: date
    closes: dict[str, time]  # every trading day in start..end and its close


_calendar: Calendar | None = None


def use_calendar(rows: list[dict] | None, start: date | None = None, end: date | None = None) -> Calendar | None:
    """Follow the broker's calendar (Alpaca /v2/calendar rows) from `start` to `end`; None goes back to the fixed lists.
    The range stops at the last listed day, since a calendar lists nothing past what the exchange has set."""
    global _calendar
    if not rows or start is None or end is None:
        _calendar = None
        return None
    closes = {r["date"]: time.fromisoformat(r["close"]) for r in rows}
    last = date.fromisoformat(max(closes))
    _calendar = Calendar(start, min(end, last), closes)
    return _calendar


def _covered(d: date) -> bool:
    return _calendar is not None and _calendar.start <= d <= _calendar.end


def trading_day(d: date) -> bool:
    if d.weekday() >= 5:
        return False
    if _covered(d):
        return d.isoformat() in _calendar.closes  # type: ignore[union-attr]
    return d.isoformat() not in HOLIDAYS


def session_close(d: date) -> time:
    if _covered(d):
        return EARLY if _calendar.closes.get(d.isoformat(), CLOSE) < CLOSE else CLOSE  # type: ignore[union-attr]
    return EARLY if d.isoformat() in EARLY_CLOSE else CLOSE


def bars_from_alpaca(raw: list[dict]) -> list[Bar]:
    out = []
    for b in raw:
        start = datetime.fromisoformat(b["t"].replace("Z", "+00:00")).astimezone(NY)
        out.append(Bar(start, float(b["o"]), float(b["h"]), float(b["l"]), float(b["c"]), float(b.get("v") or 0)))
    return sorted(out, key=lambda x: x.start)


# ---------------------------------------------------------------- daily setups (trader-scanner, unchanged)

def rsi(closes: list[float], n: int = 14) -> float | None:
    """Wilder's RSI on closes."""
    if len(closes) < n + 1:
        return None
    g = [max(0.0, closes[i] - closes[i - 1]) for i in range(1, len(closes))]
    lo = [max(0.0, closes[i - 1] - closes[i]) for i in range(1, len(closes))]
    ag, al = sum(g[:n]) / n, sum(lo[:n]) / n
    for i in range(n, len(g)):
        ag = (ag * (n - 1) + g[i]) / n
        al = (al * (n - 1) + lo[i]) / n
    return 100 - 100 / (1 + ag / al) if al else 100.0


def find_setups(closes: list[float]) -> tuple[list[str], dict]:
    """closes (oldest first, >= 30) -> (setup keys, numbers)."""
    c = closes
    last = c[-1]
    hi20 = max(c[-21:-1])
    ma20 = sum(c[-20:]) / 20.0
    ma20_prev = sum(c[-21:-1]) / 20.0
    run = c[-6] / c[-16] - 1
    rng5 = (max(c[-5:]) - min(c[-5:])) / last
    r = rsi(c)
    r_prev = rsi(c[:-1])
    tags = []
    if last > hi20:
        tags.append("breakout_20d")
    if run > 0.10 and rng5 < 0.05:
        tags.append("bull_flag")
    if c[-2] < ma20_prev and last > ma20:
        tags.append("reclaim_ma20")
    if r is not None and r < 30:
        tags.append("oversold")
    if r_prev is not None and r_prev < 30 and last > c[-2]:
        tags.append("oversold_bounce")
    return tags, {"rsi": r, "rsi_prev": r_prev, "high20": hi20, "ma20": ma20,
                  "run_pct": run * 100, "range5_pct": rng5 * 100}


def daily_closes(bars: list[Bar], now: datetime) -> list[tuple[date, float, float]]:
    """(date, close, volume) of COMPLETE daily bars: today's bar is left out until the session closes."""
    now = now.astimezone(NY)
    today = now.date()
    today_done = not trading_day(today) or now.time() >= session_close(today)
    out: dict[date, tuple[float, float]] = {}
    for b in bars:
        d = b.start.date()
        if d > today or (d == today and not today_done):
            continue
        out[d] = (b.c, b.v)
    return [(d, c, v) for d, (c, v) in sorted(out.items())]


def scan_daily(data: dict[str, list[Bar]], names: dict[str, Name], now: datetime,
               min_price: float = MIN_PRICE, min_volume: float = DAILY_MIN_VOLUME) -> tuple[list[dict], dict]:
    """Pure. data = {SYM: daily bars}. Returns (hits, counts)."""
    hits: list[dict] = []
    counts = {"requested": len(names), "fetched": 0, "illiquid": 0, "short": 0, "scanned": 0}
    for sym, meta in names.items():
        bars = daily_closes(data.get(sym) or [], now)
        if not bars:
            continue
        counts["fetched"] += 1
        d_last, price, vol = bars[-1]
        if price < min_price or (min_volume > 0 and vol < min_volume):
            counts["illiquid"] += 1
            continue
        if len(bars) < MIN_DAILY_BARS:
            counts["short"] += 1
            continue
        counts["scanned"] += 1
        tags, nums = find_setups([c for _, c, _ in bars])
        if tags:
            hits.append({"symbol": sym, "name": meta.name, "sector": meta.sector, "setups": tags,
                         "price": round(price, 2), "closeDate": d_last.isoformat(),
                         "rsi": round(nums["rsi"], 1) if nums["rsi"] is not None else None,
                         "high20": round(nums["high20"], 2), "ma20": round(nums["ma20"], 2),
                         "volume": int(vol)})
    hits.sort(key=lambda h: (-(h["price"] * h["volume"]), h["symbol"]))  # most dollars traded first
    counts["hits"] = len(hits)
    return hits, counts


# ---------------------------------------------------------------- opening-range breakout (trader-scanner rules)

def slot(day: date, k: int) -> datetime:
    return datetime.combine(day, OPEN, tzinfo=NY) + timedelta(minutes=BAR_MIN * k)


def session_bars(bars: list[Bar], day: date, cutoff: datetime) -> list[Bar]:
    """5-minute bars of `day` complete at `cutoff`, on the grid, inside the session. One per slot."""
    close_t = session_close(day)
    out: dict[datetime, Bar] = {}
    for b in bars:
        et = b.start
        if et.date() != day or et.second or et.minute % BAR_MIN:
            continue
        if et.time() < OPEN or et.time() >= close_t:
            continue
        if et + timedelta(minutes=BAR_MIN) > cutoff:
            continue  # still in progress at the cutoff
        out[et] = b
    return [out[k] for k in sorted(out)]


def usable(bars: list[Bar], day: date, cutoff: datetime, n_range: int) -> bool:
    """Every slot from 9:30 to the cutoff is there, and at least the range. A missing bar means a halt or a thin stock."""
    end = min(cutoff, datetime.combine(day, session_close(day), tzinfo=NY))
    want = int((end - slot(day, 0)).total_seconds() // (BAR_MIN * 60))
    if want < n_range or len(bars) != want:
        return False
    return all(b.start == slot(day, k) for k, b in enumerate(bars))


def orb_hit(bars: list[Bar], n_range: int) -> dict | None:
    """The first completed bar to CLOSE above the range high, with volume against the range's average bar."""
    rng = bars[:n_range]
    oh = max(b.h for b in rng)
    ol = min(b.l for b in rng)
    avg_v = sum(b.v for b in rng) / n_range
    for k in range(n_range, len(bars)):
        b = bars[k]
        if b.c > oh:
            closes_at = b.start + timedelta(minutes=BAR_MIN)
            return {"price": round(b.c, 2), "at": closes_at.strftime("%H:%M"), "barStart": b.start.strftime("%H:%M"),
                    "orHigh": round(oh, 2), "orLow": round(ol, 2), "pctOver": round((b.c / oh - 1) * 100, 2),
                    "volRatio": round(b.v / avg_v, 2) if avg_v > 0 else None, "_t": closes_at}
    return None


def orb_window(now: datetime, or_minutes: int = OR_MINUTES, until: time | None = None) -> tuple[date, datetime]:
    """-> (day, cutoff) for a scan now, or raise ScanSkip with the plain reason."""
    now = now.astimezone(NY)
    day = now.date()
    if not trading_day(day):
        raise ScanSkip(f"No session on {day}: the market is closed.")
    first_close = slot(day, or_minutes // BAR_MIN) + timedelta(minutes=BAR_MIN)
    cutoff = now.replace(second=0, microsecond=0)
    cutoff -= timedelta(minutes=cutoff.minute % BAR_MIN)
    if cutoff >= datetime.combine(day, session_close(day), tzinfo=NY):
        raise ScanSkip("The market has closed.")
    if cutoff < first_close:
        raise ScanSkip(f"The first bar after the {or_minutes}-minute range closes at {first_close:%H:%M} ET.")
    if until is not None and cutoff.time() > until:
        raise ScanSkip(f"After {until:%H:%M}, the last time for new entries: a breakout found now is expired.")
    return day, cutoff


def scan_orb(data: dict[str, list[Bar]], names: dict[str, Name], day: date, cutoff: datetime,
             or_minutes: int = OR_MINUTES, min_price: float = MIN_PRICE) -> tuple[list[dict], dict]:
    """Pure. data = {SYM: today's 5-minute bars}. Returns (hits, counts)."""
    n_range = or_minutes // BAR_MIN
    counts = {"requested": len(names), "fetched": 0, "unusable": 0, "illiquid": 0, "scanned": 0}
    hits: list[dict] = []
    for sym, meta in names.items():
        raw = data.get(sym)
        if not raw:
            continue
        counts["fetched"] += 1
        bars = session_bars(raw, day, cutoff)
        if not usable(bars, day, cutoff, n_range):
            counts["unusable"] += 1
            continue
        if bars[-1].c < min_price:
            counts["illiquid"] += 1
            continue
        counts["scanned"] += 1
        h = orb_hit(bars, n_range)
        if h:
            vol = sum(b.v for b in bars)
            hits.append({"symbol": sym, "name": meta.name, "sector": meta.sector, "setups": ["orb"],
                         "volume": int(vol), **h})
    hits.sort(key=lambda x: (x["_t"], x["symbol"]))
    for h in hits:
        del h["_t"]
    counts["hits"] = len(hits)
    return hits, counts


# ---------------------------------------------------------------- when to run

def daily_due(now: datetime, last_daily: date | None) -> bool:
    ny = now.astimezone(NY)
    return trading_day(ny.date()) and ny.time() >= DAILY_FROM and last_daily != ny.date()


def orb_due(now: datetime, last_cutoff: datetime | None, until: time) -> datetime | None:
    """The cutoff to scan at now, or None: each 5-minute bar from 9:50 to the end of the entry window, once."""
    try:
        _, cutoff = orb_window(now, OR_MINUTES, until)
    except ScanSkip:
        return None
    if last_cutoff is not None and last_cutoff.astimezone(NY) >= cutoff:
        return None
    return cutoff
