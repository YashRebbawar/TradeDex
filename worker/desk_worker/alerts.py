"""Which alert rules ring now. Pure: prices and the clock in, rules to fire out."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, time
from decimal import Decimal

from .trade_builder import NY


@dataclass(frozen=True)
class Alert:
    id: str
    type: str  # above | below | stop | target | pct-move | time | flat-by | opening-bell
    symbol: str | None
    level: Decimal | None
    time: time | None
    date: str | None  # New York day the rule is for; None lasts until it rings
    note: str
    channel: str  # push | email


@dataclass(frozen=True)
class Quote:
    price: Decimal
    prev_close: Decimal | None


def due(alerts: list[Alert], quotes: dict[str, Quote], now: datetime) -> list[tuple[Alert, str]]:
    """Rules that ring now, each with the message to send."""
    ny = now.astimezone(NY)
    today = ny.date().isoformat()
    out: list[tuple[Alert, str]] = []
    for a in alerts:
        if a.date is not None and a.date != today:
            continue
        msg = _check(a, quotes.get(a.symbol or ""), ny.time())
        if msg:
            out.append((a, msg))
    return out


def _check(a: Alert, q: Quote | None, now: time) -> str | None:
    if a.type in ("time", "flat-by", "opening-bell"):
        at = a.time or time(9, 30)
        if now < at:
            return None
        if a.type == "flat-by":
            return f"Flat-by {at:%H:%M} ET: close {a.symbol} now. Open the Order desk to approve the sell."
        if a.type == "opening-bell":
            return "Opening bell: the market is open."
        return a.note or f"It is {at:%H:%M} ET."
    if q is None or a.level is None:
        return None
    p = q.price
    lvl = f"{a.level:.2f}"
    if a.type in ("above", "target") and p >= a.level:
        word = "target" if a.type == "target" else "level"
        return f"{a.symbol} {p:.2f} reached the {word} {lvl}."
    if a.type in ("below", "stop") and p <= a.level:
        word = "stop" if a.type == "stop" else "level"
        return f"{a.symbol} {p:.2f} reached the {word} {lvl}."
    if a.type == "pct-move" and q.prev_close:
        move = (p / q.prev_close - 1) * 100
        if abs(move) >= a.level:
            return f"{a.symbol} {p:.2f} is {move:+.1f}% from yesterday's close."
    return None
