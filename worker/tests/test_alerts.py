from datetime import datetime, time, timezone
from decimal import Decimal as D

from desk_worker.alerts import Alert, Quote, due
from desk_worker.trade_builder import build_trades
from tests.test_trade_builder import IBIT_PLAN, LIMITS, at, fill

TODAY = "2026-12-17"


def alert(type, symbol=None, level=None, t=None, date=TODAY, channel="push"):
    return Alert(f"a-{type}", type, symbol, D(level) if level else None, t, date, "", channel)


def test_price_rules_ring_at_their_level():
    rules = [alert("stop", "IBIT", "25.57"), alert("target", "IBIT", "26.11"), alert("above", "SPY", "600", date=None)]
    quotes = {"IBIT": Quote(D("25.55"), D("25.40")), "SPY": Quote(D("599.99"), D("598"))}
    fired = due(rules, quotes, at("10:30"))
    assert [a.type for a, _ in fired] == ["stop"]
    assert fired[0][1] == "IBIT 25.55 reached the stop 25.57."


def test_time_rules_ring_from_their_time_on_their_day_only():
    rules = [alert("flat-by", "IBIT", t=time(15, 50)), alert("opening-bell", t=time(9, 30)), alert("time", t=time(12, 0), date="2026-12-16")]
    assert [a.type for a, _ in due(rules, {}, at("9:29"))] == []
    assert [a.type for a, _ in due(rules, {}, at("9:30"))] == ["opening-bell"]
    late = due(rules, {}, at("15:50"))
    assert [a.type for a, _ in late] == ["flat-by", "opening-bell"]
    assert "close IBIT now" in late[0][1]


def test_pct_move_uses_yesterdays_close_both_ways():
    rules = [alert("pct-move", "NVDA", "3", date=None)]
    assert due(rules, {"NVDA": Quote(D("97"), D("100"))}, at("10:00"))[0][1] == "NVDA 97.00 is -3.0% from yesterday's close."
    assert due(rules, {"NVDA": Quote(D("102"), D("100"))}, at("10:00")) == []
    assert due(rules, {}, at("10:00")) == []


def test_entries_without_an_approved_ticket_are_flagged_once_the_desk_is_used():
    fills = [fill(1, "buy", 145, "25.74", at("9:52"), "entry"), fill(2, "sell", 145, "26.11", at("11:10"), "target", "o2")]
    assert build_trades(fills, [IBIT_PLAN], LIMITS)[0].rules_followed is True
    assert build_trades(fills, [IBIT_PLAN], LIMITS, approved_entries={"o1"})[0].rules_followed is True
    [t] = build_trades(fills, [IBIT_PLAN], LIMITS, approved_entries={"other"})
    assert t.rule_breaks == ["Entry without an approved ticket"] and t.rules_followed is False
