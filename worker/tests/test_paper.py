from datetime import datetime, timedelta, timezone

import pytest

from desk_worker import gold, paper
from desk_worker.gold import Candle

UTC = timezone.utc
T0 = datetime(2026, 12, 16, 15, 0, tzinfo=UTC)  # Wednesday, London-New York overlap
SIG = {"id": "s1", "candle_at": T0, "timeframe": "5min", "side": "buy", "setup": "Support bounce", "entry": 3650.0,
       "stop": 3644.0, "tp1": 3659.0, "tp2": 3665.0, "tp3": 3674.0, "risk": 6.0, "confidence": "High"}


def test_spread_by_time():
    assert paper.spread(T0) == paper.SPREAD_LIQUID
    assert paper.spread(datetime(2026, 12, 16, 2, 0, tzinfo=UTC)) == paper.SPREAD_ASIA
    assert paper.spread(datetime(2026, 12, 16, 23, 5, tzinfo=UTC)) == paper.SPREAD_THIN  # 18:05 New York: just after the daily reopen
    assert paper.spread(T0, near_release=True) == pytest.approx(paper.SPREAD_LIQUID * 2)


def test_open_needs_enough_balance():
    t = paper.open_trade(SIG, 100.0, {"with_trend": True}, T0)
    assert t["lots"] == 0.01 and t["risk_usd"] == pytest.approx(6.22)
    assert paper.open_trade(SIG, 6.0, {}, T0) is None


def test_close_in_dollars_with_a_lesson():
    t = {**paper.open_trade(SIG, 100.0, {"with_trend": True, "session": "London"}, T0), "opened_at": T0 + timedelta(minutes=5)}
    path = [Candle(T0 + timedelta(minutes=5 * k), 3650, 3651 + 1.2 * k, 3649.5, 3651) for k in range(1, 8)]
    c = paper.close_trade(t, SIG, "tp1", T0 + timedelta(minutes=35), 0.6, path)
    assert c["pnl_usd"] == pytest.approx(0.6 * 6 - 0.22)  # 1 ounce: $1 a point, less the spread
    assert c["mae"] == pytest.approx(0.5) and c["mfe"] > 8
    assert "clean_entry" in c["tags"] and "first target" in c["went_well"]


def test_quick_wrong_way_stop_is_tagged():
    t = {**paper.open_trade(SIG, 100.0, {"with_trend": False}, T0), "opened_at": T0 + timedelta(minutes=5)}
    path = [Candle(T0 + timedelta(minutes=5), 3650, 3650.5, 3643, 3644)]
    c = paper.close_trade(t, SIG, "stop", T0 + timedelta(minutes=5), -1.0, path)
    assert c["pnl_usd"] == pytest.approx(-6.22)
    assert {"wrong_direction", "quick_stop", "against_trend"} <= set(c["tags"])
    assert c["went_wrong"] and c["learned"]


def test_scores_and_learned_blocks():
    rows = [{"setup": "Support bounce", "timeframe": "5min", "context": {"ist_block": "00:00-03:00", "with_trend": True},
             "pnl_usd": p, "risk_usd": 6.0} for p in (-6.0, 3.0, -6.0)]
    s = paper.scores(rows)
    assert s["setup"]["Support bounce"]["n"] == 3 and s["setup"]["Support bounce"]["pnl"] == -9.0
    rules = {"block": [{"setup": "Support bounce", "from": "00:00", "to": "06:00", "why": "loses in the Asian hours"}]}
    night = datetime(2026, 12, 16, 20, 0, tzinfo=UTC)  # 01:30 IST
    assert paper.blocked(rules, SIG, {}, night) == "loses in the Asian hours"
    assert paper.blocked(rules, SIG, {}, T0) is None  # 20:30 IST
    assert paper.blocked(rules, {**SIG, "setup": "Resistance rejection"}, {}, night) is None
    assert paper.blocked({"block": [{"against_trend": True}]}, SIG, {"with_trend": False}, T0)
