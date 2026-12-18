"""Calendars the desk reads: top US economic releases, and company earnings dates.

Releases come from FXMacroData's public USD calendar (no key), which is built from the official Fed, BLS,
BEA and Treasury schedules. Gold signals stop around each top release instead of one fixed 08:30 window.
FMP's free economic calendar is a paid endpoint, so FMP is used only for earnings: one request a day for the
next two weeks, which the Scanner, Watchlist and Planner use to flag names that report soon.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import date, datetime, time, timedelta, timezone

import requests

from .trade_builder import NY

MACRO_URL = "https://api.fxmacrodata.com/v1/calendar/usd"
FMP_EARNINGS_URL = "https://financialmodelingprep.com/stable/earnings-calendar"
MACRO_ROWS = 200  # about two months of US releases
EARNINGS_DAYS = 14
MACRO_EVERY = timedelta(hours=6)
STALE = timedelta(hours=36)  # older than this, gold falls back to the fixed 08:30 window

# Minutes blocked before and after a release.
RATE_DECISION = (30, 60)  # FOMC statement at 14:00 ET and the press conference at 14:30
TOP = (15, 15)  # CPI, payrolls, PCE, GDP, retail sales and the like
OTHER = (5, 15)  # other high-impact items with a time, such as the FOMC minutes
FALLBACK = (time(8, 25), time(8, 45))  # New York, when a top release has no time yet or the calendar is stale


@dataclass(frozen=True)
class MacroEvent:
    key: str
    at: datetime
    time_known: bool
    name: str
    kind: str
    top: bool
    source: str = ""

    def window(self) -> tuple[datetime, datetime] | None:
        if not self.time_known:
            return None
        before, after = RATE_DECISION if self.kind == "policy_rate" else TOP if self.top else OTHER
        return self.at - timedelta(minutes=before), self.at + timedelta(minutes=after)


@dataclass
class Macro:
    events: list[MacroEvent]
    fetched_at: datetime


class FeedError(Exception):
    pass


def _session() -> requests.Session:
    s = requests.Session()
    s.headers.update({"User-Agent": "day-trading-desk-worker"})
    return s


def parse_macro(data: dict) -> list[MacroEvent]:
    """Tier-1 USD events with a timestamp. Rows the provider marks without a time keep their date only."""
    if not isinstance(data, dict) or str(data.get("currency", "")).upper() != "USD" or not isinstance(data.get("data"), list):
        raise FeedError("FXMacroData answered without a USD calendar")
    out = []
    for e in data["data"]:
        ts = e.get("announcement_datetime")
        if e.get("market_tier") != 1 or not isinstance(ts, int) or isinstance(ts, bool):
            continue
        kind = str(e.get("release") or e.get("event_type") or "")
        key = str(e.get("calendar_event_id") or f"{kind}-{ts}")
        out.append(MacroEvent(
            key=key[:200], at=datetime.fromtimestamp(ts, timezone.utc), time_known=bool(e.get("time_announced")),
            name=str(e.get("name") or kind)[:200], kind=kind[:60], top=bool(e.get("top_tier_for_currency")),
            source=str(e.get("source") or "")[:120]))
    return out


def fetch_macro(now: datetime, session: requests.Session | None = None) -> Macro:
    r = (session or _session()).get(MACRO_URL, params={"limit": MACRO_ROWS}, timeout=20)
    if r.status_code != 200:
        raise FeedError(f"FXMacroData answered {r.status_code}")
    try:
        data = r.json()
    except ValueError:
        raise FeedError("FXMacroData answered without JSON") from None
    return Macro(parse_macro(data), now)


def parse_earnings(data) -> list[dict]:
    if not isinstance(data, list):
        msg = str(data.get("Error Message") or data)[:200] if isinstance(data, dict) else "no list"
        raise FeedError(f"FMP earnings: {msg}")
    out = []
    for r in data:
        sym, day = str(r.get("symbol") or "").upper(), r.get("date")
        if not sym or len(sym) > 12 or not isinstance(day, str):
            continue
        try:
            d = date.fromisoformat(day[:10])
        except ValueError:
            continue
        est = r.get("epsEstimated")
        out.append({"symbol": sym, "day": d, "eps_estimate": est if isinstance(est, (int, float)) else None})
    return out


def fetch_earnings(key: str, start: date, end: date, session: requests.Session | None = None) -> list[dict]:
    """One FMP request (one of the free plan's 250 a day)."""
    r = (session or _session()).get(FMP_EARNINGS_URL, params={"from": start.isoformat(), "to": end.isoformat(), "apikey": key},
                                    timeout=20)
    if r.status_code in (401, 402, 403, 429):
        raise FeedError(f"FMP answered {r.status_code}: {r.text[:160]}".replace(key, "***"))
    try:
        data = r.json()
    except ValueError:
        raise FeedError(f"FMP answered {r.status_code} without JSON") from None
    return parse_earnings(data)


def _et(t: datetime) -> str:
    return t.astimezone(NY).strftime("%H:%M")


def release_gate(now: datetime, macro: Macro | None) -> dict:
    """The gold no-trade gate for US data. With a fresh calendar it blocks around each top release; without
    one it falls back to the fixed 08:25-08:45 New York window on weekdays."""
    ny = now.astimezone(NY)
    if macro is None or now - macro.fetched_at > STALE:
        blocked = ny.weekday() < 5 and FALLBACK[0] <= ny.time() < FALLBACK[1]
        return {"name": "Outside the 08:30 New York data release", "hard": True, "ok": not blocked,
                "detail": "release calendar unavailable, so the fixed 08:25-08:45 ET window applies; check FOMC days by hand"}
    for e in macro.events:
        w = e.window()
        if w and w[0] <= now < w[1]:
            return {"name": "Outside top US releases", "hard": True, "ok": False,
                    "detail": f"{e.name} at {_et(e.at)} ET: no entries {_et(w[0])}-{_et(w[1])} ET"}
        if not e.time_known and e.top and e.at.astimezone(NY).date() == ny.date() and FALLBACK[0] <= ny.time() < FALLBACK[1]:
            return {"name": "Outside top US releases", "hard": True, "ok": False,
                    "detail": f"{e.name} is today, time not announced: no entries 08:25-08:45 ET"}
    ahead = [e for e in macro.events if e.time_known and (e.top or e.kind == "policy_rate") and now <= e.at <= now + timedelta(hours=24)]
    if ahead:
        e = min(ahead, key=lambda x: x.at)
        w = e.window()
        detail = f"next: {e.name} at {_et(e.at)} ET, entries stop {_et(w[0])}-{_et(w[1])} ET"
    else:
        detail = "no top US release in the next 24 hours (official schedules via FXMacroData)"
    return {"name": "Outside top US releases", "hard": True, "ok": True, "detail": detail}
