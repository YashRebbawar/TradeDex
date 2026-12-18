"""Turn broker fills into trades: one trade per round trip from flat to flat.

Pure functions, no I/O, so the rules are easy to test. Long trades only.
"""

from __future__ import annotations

import uuid
from dataclasses import dataclass, field
from datetime import datetime, time
from decimal import ROUND_HALF_UP, Decimal
from zoneinfo import ZoneInfo

NY = ZoneInfo("America/New_York")
TRADE_NS = uuid.UUID("6f1d2c1e-7a53-4b0e-9a57-3d1c4f0b8e21")


@dataclass(frozen=True)
class Fill:
    broker_fill_id: str
    broker_order_id: str
    symbol: str
    side: str  # "buy" | "sell"
    qty: Decimal
    price: Decimal
    filled_at: datetime  # timezone-aware
    leg: str  # entry | stop | target | flatten | manual
    paper: bool = True


@dataclass(frozen=True)
class Plan:
    id: str | None
    symbol: str
    date: str  # New York trading day, YYYY-MM-DD
    setup: str
    entry: Decimal | None
    stop: Decimal | None
    target: Decimal | None
    flat_by: time | None = None


@dataclass(frozen=True)
class Limits:
    max_loss_per_trade: Decimal
    max_trades_per_day: int
    entry_window_start: time
    entry_window_end: time
    flat_by: time


@dataclass
class Trade:
    id: str
    symbol: str
    date: str
    plan: Plan | None
    entry_fills: list[Fill] = field(default_factory=list)
    exit_fills: list[Fill] = field(default_factory=list)
    qty: Decimal = Decimal(0)
    entry_price: Decimal = Decimal(0)
    exit_price: Decimal | None = None
    exit_reason: str | None = None
    result_usd: Decimal | None = None
    result_r: Decimal | None = None
    rules_followed: bool | None = None
    rule_breaks: list[str] = field(default_factory=list)

    @property
    def entered_at(self) -> datetime:
        return self.entry_fills[0].filled_at

    @property
    def exited_at(self) -> datetime | None:
        return self.exit_fills[-1].filled_at if self.exit_price is not None else None

    @property
    def paper(self) -> bool:
        return self.entry_fills[0].paper


def q2(x: Decimal) -> Decimal:
    return x.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)


def q4(x: Decimal) -> Decimal:
    return x.quantize(Decimal("0.0001"), rounding=ROUND_HALF_UP)


def ny_date(at: datetime) -> str:
    return at.astimezone(NY).date().isoformat()


def ny_time(at: datetime) -> time:
    return at.astimezone(NY).time()


def weighted(fills: list[Fill]) -> tuple[Decimal, Decimal]:
    qty = sum((f.qty for f in fills), Decimal(0))
    return qty, (sum((f.qty * f.price for f in fills), Decimal(0)) / qty if qty else Decimal(0))


def exit_reason(last: Fill, flat_by: time) -> str:
    if last.leg in ("stop", "target"):
        return last.leg
    if ny_time(last.filled_at) >= flat_by:
        return "flat-by"
    return "manual"


def match_plan(symbol: str, date: str, entry: Decimal, plans: list[Plan], used: set[int]) -> Plan | None:
    """The unused plan for this symbol and day whose entry is nearest the fill."""
    best: tuple[Decimal, int] | None = None
    for i, p in enumerate(plans):
        if i in used or p.symbol != symbol or p.date != date:
            continue
        gap = abs((p.entry or entry) - entry)
        if best is None or gap < best[0]:
            best = (gap, i)
    if best is None:
        return None
    used.add(best[1])
    return plans[best[1]]


def build_trades(
    fills: list[Fill],
    plans: list[Plan],
    limits: Limits,
    implied: dict[str, Plan] | None = None,
    now: datetime | None = None,
    approved_entries: set[str] | None = None,
) -> list[Trade]:
    """Walk each symbol's fills in time order; a trade opens when the position leaves 0 and closes when it returns.

    `implied` maps an entry order id to a plan read from its bracket legs, used when no saved plan matches.
    `approved_entries`, once the Order desk is in use, holds the broker ids of approved entry orders;
    an entry outside it is flagged.
    """
    implied = implied or {}
    trades: list[Trade] = []
    used: set[int] = set()
    # Paper and live are separate accounts: a position is per (account, symbol), never mixed.
    open_by_key: dict[tuple[bool, str], Trade] = {}
    position: dict[tuple[bool, str], Decimal] = {}

    for f in sorted(fills, key=lambda f: (f.filled_at, f.broker_fill_id)):
        key = (f.paper, f.symbol)
        pos = position.get(key, Decimal(0))
        t = open_by_key.get(key)
        if f.side == "buy":
            if t is None:
                date = ny_date(f.filled_at)
                plan = match_plan(f.symbol, date, f.price, plans, used) or implied.get(f.broker_order_id)
                t = Trade(id=str(uuid.uuid5(TRADE_NS, f.broker_fill_id)), symbol=f.symbol, date=date, plan=plan)
                open_by_key[key] = t
                trades.append(t)
            t.entry_fills.append(f)
            position[key] = pos + f.qty
        else:
            if t is None:
                # A sell with nothing open from these fills (e.g. bought before the sync window): skip it.
                continue
            t.exit_fills.append(f)
            position[key] = pos - f.qty
            if position[key] <= 0:
                position[key] = Decimal(0)
                del open_by_key[key]

    per_day: dict[str, int] = {}
    for t in sorted(trades, key=lambda t: t.entered_at):
        per_day[t.date] = per_day.get(t.date, 0) + 1
        _settle(t, limits, per_day[t.date], open_by_key.get((t.paper, t.symbol)) is t, now)
        if approved_entries is not None and t.entry_fills[0].broker_order_id not in approved_entries:
            t.rule_breaks.insert(0, "Entry without an approved ticket")
            if t.rules_followed is not None:
                t.rules_followed = False
    return trades


def _settle(t: Trade, limits: Limits, nth_today: int, still_open: bool, now: datetime | None) -> None:
    qty, entry = weighted(t.entry_fills)
    t.qty = qty
    t.entry_price = q4(entry)
    plan = t.plan
    stop = plan.stop if plan else None
    flat_by = (plan.flat_by if plan and plan.flat_by else None) or limits.flat_by
    breaks: list[str] = []

    if stop is None:
        breaks.append("No stop set")
    else:
        risk = (entry - stop) * qty
        if risk > limits.max_loss_per_trade:
            breaks.append(f"Risked ${q2(risk)} at the stop, over the ${q2(limits.max_loss_per_trade)} limit")
    start = ny_time(t.entered_at)
    if not (limits.entry_window_start <= start <= limits.entry_window_end):
        breaks.append("Entered outside the entry window")
    if nth_today > limits.max_trades_per_day:
        breaks.append(f"Trade {nth_today} of the day, over the limit of {limits.max_trades_per_day}")

    if still_open:
        if now is not None and (ny_date(now) > t.date or ny_time(now) > flat_by):
            breaks.append("Held past the flat-by time")
        t.rule_breaks = breaks
        t.rules_followed = None
        return

    _, exit_ = weighted(t.exit_fills)
    last = t.exit_fills[-1]
    t.exit_price = q4(exit_)
    t.exit_reason = exit_reason(last, flat_by)
    t.result_usd = q2((exit_ - entry) * qty)
    if stop is not None and entry > stop:
        t.result_r = q2((exit_ - entry) / (entry - stop))
        if t.result_r < Decimal("-1.10"):
            breaks.append(f"Exit below the stop: lost {abs(t.result_r)}R")
    if ny_date(last.filled_at) != t.date:
        breaks.append("Held overnight")
    elif ny_time(last.filled_at) > flat_by:
        breaks.append("Held past the flat-by time")
    t.rule_breaks = breaks
    t.rules_followed = not breaks
