from datetime import datetime, timedelta, timezone

import pytest

from desk_worker import btc, mt5
from desk_worker.gold import Candle

T0 = datetime(2026, 12, 1, tzinfo=timezone.utc)


def series(minutes, closes, start=T0, wick=20.0):
    out, prev = [], closes[0]
    for i, c in enumerate(closes):
        out.append(Candle(start + timedelta(minutes=minutes * i), prev, max(prev, c) + wick, min(prev, c) - wick, c))
        prev = c
    return out


FLAT = [50000 + (30 if i % 2 else -30) for i in range(149)]
RISING = [45000 + 60 * i for i in range(120)]
FALLING = [55000 - 60 * i for i in range(120)]


def test_a_close_above_the_range_with_the_trend_is_a_buy_with_a_two_atr_stop():
    cs = series(60, FLAT + [50140])
    view, s = btc.read(btc.FRAMES["1h"], cs, series(240, RISING), spread=12)
    assert view["state"] == "signal" and s["side"] == "buy" and s["entry"] == 50140
    atr = btc.atrs(cs[:-1])[-1]
    assert s["risk"] == round(2 * atr, 2) and abs(s["entry"] - s["stop"] - s["risk"]) < 0.02
    assert abs(s["tp3"] - s["entry"] - 4 * s["risk"]) < 0.05


def test_no_signal_against_the_trend_inside_the_range_on_a_spike_or_near_news():
    f, up = btc.FRAMES["1h"], series(240, RISING)
    assert btc.read(f, series(60, FLAT + [50140]), series(240, FALLING))[1] is None
    assert btc.read(f, series(60, FLAT + [50010]), up)[1] is None
    view, s = btc.read(f, series(60, FLAT + [51000]), up)
    assert s is None and "spike" in view["reason"]
    view, s = btc.read(f, series(60, FLAT + [50140]), up, {"ok": False, "detail": "CPI at 08:30 ET"})
    assert s is None and "CPI" in view["reason"]
    assert btc.read(f, series(60, FLAT + [49860]), series(240, FALLING))[1]["side"] == "sell"


def test_outcome_ignores_candles_from_before_the_entry():
    _, s = btc.read(btc.FRAMES["1h"], series(60, FLAT + [50140]), series(240, RISING))
    during = [Candle(s["candle_at"] + timedelta(minutes=5 * i), 50000, 50010, 40000, 50000) for i in range(1, 12)]
    assert btc.outcome(s, during, s["candle_at"] + timedelta(hours=1)) is None
    after = Candle(s["candle_at"] + timedelta(hours=1), 50140, 50140, 40000, 40000)
    assert btc.outcome(s, during + [after], after.at + timedelta(minutes=5))[0] == "stop"


def test_job_reads_each_close_once_and_lets_a_late_one_go():
    job, now = btc.Job(), datetime(2026, 12, 25, 12, 0, 20, tzinfo=timezone.utc)
    assert job.due(now) == ["5min", "15min", "1h", "4h"]
    assert job.due(now - timedelta(seconds=10)) == []
    job.done["5min"] = now.replace(second=0)
    assert job.due(now + timedelta(minutes=1)) == ["15min", "1h", "4h"]
    assert job.due(now + timedelta(minutes=4, seconds=30)) == []


class FakeBridge:
    def __init__(self, now, offset=0):
        self.now, self.offset, self.calls = now, offset, []

    def call(self, op, **a):
        self.calls.append(op)
        if op == "symbol":
            assert a["match"] == "BTCUSD"
            return {"name": "BTCUSDm", "bid": 50134.0, "ask": 50146.0, "contract_size": 1, "volume_min": 0.01, "point": 0.01}
        m = btc.MINUTES[a["timeframe"]]
        closes = (FLAT + [50140] if a["timeframe"] == "1h" else RISING + [RISING[-1] - 10] if m >= 240  # up, but no new high of its own
                   else FLAT + [50000])
        start = self.now.replace(second=0) - timedelta(minutes=m * len(closes))
        rows = [[int(c.at.timestamp()) + self.offset, c.o, c.h, c.l, c.c] for c in series(m, closes, start)]
        rows.append([int(self.now.replace(second=0).timestamp()) + self.offset, 1, 1, 1, 1])  # the forming candle
        return {"name": "BTCUSDm", "tick": self.now.timestamp() + self.offset, "candles": rows}


class FakeDB:
    def __init__(self):
        self.saved, self.state, self.open = [], None, []

    def open_btc_signals(self): return self.open
    def save_btc_signal(self, s): self.saved.append(s); return "id1"
    def save_btc_state(self, at, d, error=None): self.state = (d, error)
    def commit(self): pass


def test_run_saves_one_signal_and_corrects_the_brokers_clock():
    now = datetime(2026, 12, 25, 12, 0, 20, tzinfo=timezone.utc)
    for offset in (0, 7200):
        db, job = FakeDB(), btc.Job()
        new = btc.run(db, job, FakeBridge(now, offset), now)
        assert [s["timeframe"] for s in new] == ["1h"] and new[0]["spread"] == 12
        assert new[0]["candle_at"] == now.replace(second=0) - timedelta(hours=1)
        assert db.state[1] is None and set(db.state[0]["frames"]) == set(btc.FRAMES)
        assert btc.run(db, job, FakeBridge(now, offset), now + timedelta(minutes=1)) == []
        db.open = [{**new[0], "id": "id1", "candle_at": now.replace(second=0) - timedelta(hours=1)}]
        assert btc.run(db, btc.Job(), FakeBridge(now, offset), now) == []  # one open signal per timeframe


SYM = {"name": "BTCUSDm", "bid": 50134.0, "ask": 50146.0, "contract_size": 1, "volume_min": 0.01, "point": 0.01, "stops_level": 0}
SIG = {"id": "s", "timeframe": "1h", "side": "buy", "setup": "Breakout", "entry": 50140.0, "stop": 49340.0, "tp1": 51340.0, "tp2": 52140.0, "tp3": 53340.0, "risk": 800.0}


def test_plan_limits_spread_and_risk_for_bitcoin():
    now = T0
    order, _ = mt5.plan(SIG, SYM, now, btc.MARKET, 392)
    assert order["volume"] == 0.01 and order["symbol"] == "BTCUSDm"
    assert "Spread" in mt5.plan({**SIG, "risk": 60.0}, SYM, now, btc.MARKET, 392)[1]
    assert "of the balance" in mt5.plan(SIG, SYM, now, btc.MARKET, 150)[1]
    assert "of the balance" in mt5.plan(SIG, {**SYM, "contract_size": 100}, now, btc.MARKET, 392)[1]


def test_limits_shared_across_markets_and_the_five_minute_cap():
    assert mt5.day_block([{"profit": -5}], 370, [{"profit": -5}, {"profit": -20}]).startswith("Down $25.00")
    two = [{"profit": -2, "timeframe": "5min"}] * 2
    assert "5-minute losses" in mt5.frame_block(two, "5min", btc.MARKET)
    assert mt5.frame_block(two, "1h", btc.MARKET) is None and mt5.day_block(two, 390) is None


def test_mood_needs_a_year_and_reads_strength():
    assert btc.mood(series(1440, RISING)) is None
    assert btc.mood(series(1440, [30000 + 60 * i for i in range(300)]))["label"] == "Strong"
    assert btc.mood(series(1440, [80000 - 150 * i for i in range(300)]))["label"] == "Weak"


def test_an_old_bridge_that_answers_with_gold_is_refused():
    class Old:
        def call(self, op, **a): return {"name": "XAUUSDm", "bid": 3636.8, "ask": 3637.0}
    with pytest.raises(mt5.BridgeError):
        btc.run(FakeDB(), btc.Job(), Old(), datetime(2026, 12, 25, 12, 0, 20, tzinfo=timezone.utc))


def test_a_four_hour_candle_is_due_every_four_hours_only():
    at = lambda h: datetime(2026, 12, 26, h, 0, 30, tzinfo=timezone.utc)  # noqa: E731
    assert [h for h in range(24) if "4h" in btc.Job().due(at(h))] == [0, 4, 8, 12, 16, 20]
    assert all({"5min", "15min", "1h"} <= set(btc.Job().due(at(h))) for h in range(24))
    db = FakeDB()
    btc.run(db, btc.Job(), FakeBridge(at(5)), at(5))
    assert db.state[1] is None  # no "4-hour candle not published" at 05:00
