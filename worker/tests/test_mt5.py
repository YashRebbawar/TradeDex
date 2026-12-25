from datetime import datetime, timedelta, timezone

from desk_worker import mt5

NOW = datetime(2026, 12, 18, 14, 0, tzinfo=timezone.utc)
SIG = {"id": "s1", "side": "buy", "setup": "pullback", "entry": 2650.0, "stop": 2647.0, "tp1": 2653.0, "tp2": 2656.0,
       "tp3": 2659.0, "risk": 3.0, "created_at": NOW - timedelta(minutes=1)}
SYM = {"name": "XAUUSDm", "bid": 2650.10, "ask": 2650.30, "point": 0.01, "stops_level": 0, "volume_min": 0.01}


def test_plan_places_the_signal_with_its_stop_and_third_target():
    order, why = mt5.plan(SIG, SYM, NOW)
    assert order == {"symbol": "XAUUSDm", "side": "buy", "volume": 0.01, "sl": 2647.0, "tp": 2659.0, "comment": "desk pullback"}
    assert why == "spread $0.20"


def test_plan_skips_old_signals_wide_spread_and_runaway_price():
    assert mt5.plan({**SIG, "created_at": NOW - timedelta(minutes=7)}, SYM, NOW)[0] is None
    order, why = mt5.plan(SIG, {**SYM, "ask": 2651.20}, NOW)
    assert order is None and "Spread" in why
    order, why = mt5.plan(SIG, {**SYM, "bid": 2651.0, "ask": 2651.2}, NOW)  # 1.2 past entry, limit 0.9
    assert order is None and "moved $1.20" in why
    sell = {**SIG, "side": "sell", "stop": 2653.0, "tp1": 2647.0, "tp2": 2644.0, "tp3": 2641.0}
    assert mt5.plan(sell, SYM, NOW)[0]["sl"] == 2653.0  # sells at the bid, 0.10 better than the entry
    assert mt5.plan(SIG, {**SYM, "stops_level": 400}, NOW)[0] is None  # broker needs 4.00 to the stop


def test_trail_moves_the_stop_up_the_ladder_once_each():
    pos = {"side": "buy", "stage": 0, "entry": 2650.3, "price_open": 2650.3}
    assert mt5.trail(SIG, pos, 2652.0, 2652.2) is None
    assert mt5.trail(SIG, pos, 2653.1, 2653.3) == (1, 2650.3)
    assert mt5.trail(SIG, {**pos, "stage": 1}, 2653.5, 2653.7) is None
    assert mt5.trail(SIG, {**pos, "stage": 1}, 2656.0, 2656.2) == (2, 2653.0)
    sell = {**SIG, "side": "sell", "tp1": 2647.0, "tp2": 2644.0}
    assert mt5.trail(sell, {**pos, "side": "sell"}, 2646.8, 2646.9) == (1, 2650.3)  # a sell closes at the ask


def test_day_block_after_three_losses_or_six_percent():
    assert mt5.day_block([{"profit": -1}, {"profit": -1}], 98) is None
    assert "3 losses" in mt5.day_block([{"profit": -1}] * 3, 97)
    assert "Down $7.00" in mt5.day_block([{"profit": -7}], 93)
    assert mt5.day_block([{"profit": -7}, {"profit": 10}], 103) is None


def test_closed_by_reads_the_deals():
    deals = [{"entry": 0, "reason": 3, "price": 2650.3, "profit": 0, "swap": 0, "commission": 0, "time": 1, "comment": "desk pullback"},
             {"entry": 1, "reason": 4, "price": 2647.0, "profit": -3.3, "swap": 0, "commission": 0, "time": 1766066400, "comment": "[sl 2647.00]"}]
    how, exit_, profit, at = mt5.closed_by(deals)
    assert (how, exit_, profit) == ("stop", 2647.0, -3.3) and at.year == 2025
    deals[1] = {**deals[1], "reason": 3, "comment": "desk time"}
    assert mt5.closed_by(deals)[0] == "time"


def test_ist_day_starts_at_midnight_india():
    assert mt5.ist_day_start(NOW) == datetime(2026, 12, 17, 18, 30, tzinfo=timezone.utc)


class FakeDB:
    def __init__(self, on=True):
        self.on, self.rows, self.status, self.open = on, [], None, []

    def mt5_settings(self): return {"on": self.on, "close_all": False}
    def save_mt5_status(self, s): self.status = s
    def commit(self): pass
    def mt5_open_trades(self): return self.open
    def mt5_closed_since(self, _since): return []
    def account_closed_since(self, _since): return []
    def new_gold_signals(self, _since): return [SIG]
    def open_mt5_trade(self, sig, t): self.rows.append(("open", t))
    def skip_mt5_trade(self, sig, why): self.rows.append(("skipped", why))
    def fail_mt5_trade(self, sig, why): self.rows.append(("failed", why))


class FakeBridge:
    def __init__(self, demo=True):
        self.demo, self.calls = demo, []

    def call(self, op, **a):
        self.calls.append(op)
        if op == "status":
            return {"demo": self.demo, "connected": True, "balance": 100.0, "equity": 100.0}
        if op == "symbol":
            return SYM
        if op == "positions":
            return {"positions": []}
        if op == "open":
            return {"ok": True, "order": 42, "price": 2650.3, "volume": 0.01, "bid": 2650.1, "ask": 2650.3}
        raise AssertionError(op)


def test_run_enters_a_new_signal_on_a_demo_account():
    db, br = FakeDB(), FakeBridge()
    assert "opened buy 42" in mt5.run(db, br, NOW)
    assert db.rows[0][0] == "open" and db.rows[0][1]["ticket"] == 42 and db.status["demo"] is True


def test_run_never_trades_an_account_that_is_not_demo():
    db, br = FakeDB(), FakeBridge(demo=False)
    mt5.run(db, br, NOW)
    assert "open" not in br.calls and db.rows == [] and "not a demo" in db.status["error"]


def test_run_does_nothing_when_switched_off():
    db, br = FakeDB(on=False), FakeBridge()
    mt5.run(db, br, NOW)
    assert "open" not in br.calls and db.rows == []


def test_run_trades_every_timeframe_but_only_one_open_trade_per_timeframe():
    db, br = FakeDB(), FakeBridge()
    db.open = [{"id": "t0", "ticket": 7, "timeframe": "5min", "opened_at": None, "signal_id": "s0", "stage": 0, "entry": 2650.0}]
    br_positions = {"positions": [{"ticket": 7}]}
    orig = br.call
    br.call = lambda op, **a: br_positions if op == "positions" else ({"ok": True} if op == "modify" else orig(op, **a))
    db.gold_signal = lambda _id: None
    hour = {**SIG, "id": "s2", "timeframe": "1h"}
    five = {**SIG, "id": "s3", "timeframe": "5min"}
    db.new_gold_signals = lambda _since: [hour, five]
    mt5.run(db, br, NOW)
    assert db.rows[0][0] == "open"
    assert db.rows[1] == ("skipped", "A 5-minute trade was already open: one per timeframe.")


def test_a_one_hour_trade_is_held_longer_than_a_five_minute_one():
    assert mt5.HOLD["1h"] > mt5.HOLD["15min"] > mt5.HOLD["5min"]
