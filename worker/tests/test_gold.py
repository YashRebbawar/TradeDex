from datetime import date, datetime, timedelta, timezone

import pytest

from desk_worker import gold
from desk_worker.gold import Candle, Credits

UTC = timezone.utc


def at(s: str) -> datetime:
    return datetime.fromisoformat(s).replace(tzinfo=UTC)


def test_gold_hours():
    assert gold.gold_open(at("2026-12-16 15:00"))  # Wednesday
    assert not gold.gold_open(at("2026-12-16 22:30"))  # 17:30 New York: daily break
    assert not gold.gold_open(at("2026-12-18 22:30"))  # Friday after 17:00 New York
    assert not gold.gold_open(at("2026-12-19 12:00"))  # Saturday
    assert not gold.gold_open(at("2026-12-20 22:00"))  # Sunday 17:00 New York
    assert gold.gold_open(at("2026-12-20 23:30"))  # Sunday 18:30 New York


def test_gold_is_closed_on_holidays():
    assert gold.gold_open(at("2026-12-24 18:30"))  # 13:30 New York on Christmas Eve
    assert not gold.gold_open(at("2026-12-24 23:46"))
    assert not gold.gold_open(at("2026-12-25 15:00"))
    assert gold.gold_open(at("2025-12-26 00:00"))  # Christmas Day on a Thursday: reopens 18:00 New York
    assert not gold.gold_open(at("2027-01-01 15:00"))
    assert [gold.good_friday(y).isoformat() for y in (2024, 2025, 2026, 2027)] == ["2024-03-29", "2025-04-18", "2026-04-03", "2027-03-26"]
    assert not gold.gold_open(at("2027-03-26 15:00"))


def test_due_waits_for_the_close_to_settle():
    assert not gold.due(at("2026-12-16 15:05:10"), at("2026-12-16 15:00:25"), 5)  # 15:05 close not settled yet
    assert gold.due(at("2026-12-16 15:05:30"), at("2026-12-16 15:00:25"), 5)
    assert not gold.due(at("2026-12-16 15:08:00"), at("2026-12-16 15:05:30"), 5)
    assert gold.due(at("2026-12-16 15:15:30"), at("2026-12-16 15:00:30"), 15)
    assert gold.due(at("2026-12-16 15:15:30"), None, 15)


def test_a_candle_is_read_20_seconds_after_its_close():
    assert gold.settle_wait(at("2026-12-16 15:05:02")) == 18
    assert gold.settle_wait(at("2026-12-16 15:05:20")) is None
    assert gold.settle_wait(at("2026-12-16 15:07:00")) is None


class SlowApi:
    """Answers like Twelve Data: the 15:00 candle appears only from the second 5-minute read on."""
    def __init__(self):
        self.asked = []

    def candles(self, interval, count, now):
        self.asked.append(interval)
        if interval == "15min":
            last = at("2026-12-16 14:45:00")
        else:
            last = at("2026-12-16 14:55:00" if self.asked.count("5min") == 1 else "2026-12-16 15:00:00")
        return [Candle(last, 1.0, 1.0, 1.0, 1.0)]


class Reached(Exception):
    """The candles were accepted and the reading began."""


class CandleDB:
    def __init__(self):
        self.errors = []

    def gold_credits(self, day, cap):
        return {"day": day, "used": 0, "cap": cap, "exhausted_until": None}

    def save_gold_state(self, now, credits, reading, error, step):
        self.errors.append(error)

    def commit(self):
        pass

    def gold_windows(self):
        raise Reached


def test_a_candle_that_is_not_out_yet_is_read_again():
    from desk_worker import main
    db, job = CandleDB(), main.GoldJob("k")
    job.api = SlowApi()
    assert main.run_gold(db, job, None, at("2026-12-16 15:05:20")) is None
    assert db.errors == [None] and job.last5 is None and job.last15 is None
    with pytest.raises(Reached):
        main.run_gold(db, job, None, at("2026-12-16 15:06:00"))
    assert job.api.asked == ["15min", "5min", "15min", "5min"]  # the 15-minute signal is not lost either


def test_credits_roll_and_pace():
    c = Credits(date(2026, 12, 15), 700, 500)
    c.roll(at("2026-12-16 10:00"))
    assert (c.day, c.used) == (date(2026, 12, 16), 0)
    assert gold.pace(c, at("2026-12-16 10:00"), 14) == 1  # 14 h x 16 = 224 <= 500
    c.used = 400
    assert gold.pace(c, at("2026-12-16 10:00"), 14) == 2  # 100 left, 224 needed: half pace
    c.used = 500
    assert gold.pace(c, at("2026-12-16 10:00"), 14) == 0  # cap reached
    c = Credits(date(2026, 12, 16), 10, 900)
    assert c.left() == 790  # never above the free plan's 800
    c.exhausted_until = at("2026-12-17 00:00")
    assert gold.pace(c, at("2026-12-16 10:00"), 1) == 0


def test_parse_drops_the_forming_candle_and_flags_credits():
    data = {"values": [
        {"datetime": "2026-12-16 15:05:00", "open": "1", "high": "2", "low": "0.5", "close": "1.5"},
        {"datetime": "2026-12-16 15:00:00", "open": "1", "high": "2", "low": "0.5", "close": "1.2"},
    ]}
    cs = gold.parse(data, "5min", at("2026-12-16 15:07"))
    assert [c.at for c in cs] == [at("2026-12-16 15:00")]
    with pytest.raises(gold.GoldApiError) as e:
        gold.parse({"status": "error", "code": 429, "message": "You have run out of API credits for the day."}, "5min", at("2026-12-16 15:07"))
    assert e.value.out_of_credits
    with pytest.raises(gold.GoldApiError) as e:
        gold.parse({"status": "error", "code": 429, "message": "You have run out of API credits for the current minute."}, "5min", at("2026-12-16 15:07"))
    assert not e.value.out_of_credits


def series(start: datetime, minutes: int, closes: list[float], wiggle: float = 1.0) -> list[Candle]:
    out, prev = [], closes[0]
    for i, c in enumerate(closes):
        out.append(Candle(start + timedelta(minutes=minutes * i), prev, max(prev, c) + wiggle, min(prev, c) - wiggle, c))
        prev = c
    return out


def test_indicators():
    up = series(at("2026-12-16 00:00"), 15, [3600 + i for i in range(40)])
    assert gold.trend(up) == "up"
    assert gold.rsi(up) == 100.0
    assert gold.atr(up) == pytest.approx(3.0, abs=0.01)
    down = series(at("2026-12-16 00:00"), 15, [3640 - i for i in range(40)])
    assert gold.trend(down) == "down"


def uptrend_with_bounce(now: datetime) -> tuple[list[Candle], list[Candle]]:
    """15-minute uptrend; on 5 minutes a dip makes a swing low at 3650, a rally, then a pullback that tags 3650
    and closes near its high."""
    c15 = series(now - timedelta(minutes=15 * 41), 15, [3600 + 1.2 * i for i in range(40)])
    closes = [3660 + (i % 4) for i in range(20)] + [3657, 3654, 3651, 3654, 3657, 3660, 3663, 3664, 3662, 3659, 3656, 3654]
    c5 = series(now - timedelta(minutes=5 * (len(closes) + 1)), 5, closes, 0.6)
    # the swing low: one bar dips to 3650.0
    i = 22
    c5[i] = Candle(c5[i].at, c5[i].o, c5[i].h, 3650.0, c5[i].c)
    last = c5[-1]
    c5.append(Candle(last.at + timedelta(minutes=5), 3653.5, 3655.6, 3650.4, 3655.2))  # tag and reject
    return c5, c15


def test_support_bounce_signal_with_trend():
    now = at("2026-12-16 15:00:30")  # overlap session, Wednesday
    c5, c15 = uptrend_with_bounce(now)
    r = gold.read(now, c5, c15)
    assert r.state == "signal", r.reason
    s = r.signal
    assert s["side"] == "buy" and s["setup"] == "Support bounce"
    assert s["stop"] < 3650.4 < s["entry"]
    assert s["tp1"] - s["entry"] == pytest.approx(1.5 * s["risk"], abs=0.01)
    assert s["tp2"] - s["entry"] == pytest.approx(2.5 * s["risk"], abs=0.01)
    assert s["tp3"] - s["entry"] == pytest.approx(4.0 * s["risk"], abs=0.01)
    assert 5.0 <= s["risk"] <= 8.0


def test_signal_against_the_trend_is_only_watching():
    now = at("2026-12-16 15:00:30")
    c5, _ = uptrend_with_bounce(now)
    c15 = series(now - timedelta(minutes=15 * 41), 15, [3700 - 1.2 * i for i in range(40)])
    r = gold.read(now, c5, c15)
    assert r.state == "watching" and "15-minute trend is down" in r.reason


def test_hard_gates():
    c5, c15 = uptrend_with_bounce(at("2026-12-16 21:30:30"))
    r = gold.read(at("2026-12-16 21:30:30"), c5, c15)  # rollover hour
    assert r.state == "no-trade" and "rollover" in r.reason
    c5, c15 = uptrend_with_bounce(at("2026-12-16 13:35:30"))  # 08:35 New York
    assert gold.read(at("2026-12-16 13:35:30"), c5, c15).state == "no-trade"
    c5, c15 = uptrend_with_bounce(at("2026-12-16 15:00:30"))
    r = gold.read(at("2026-12-16 15:40:00"), c5, c15)  # candles 40 minutes old
    assert r.state == "no-trade" and "Fresh candles" in r.reason
    assert gold.read(at("2026-12-19 12:00"), c5, c15).state == "closed"


def test_spread_gate():
    assert gold.spread_window(at("2026-12-20 23:30")) == "first hour after the Sunday open"
    assert gold.spread_window(at("2026-12-18 21:50")) == "last 15 minutes before the Friday close"
    assert gold.spread_window(at("2026-12-16 23:05")) == "first 15 minutes after the daily reopen"
    assert gold.spread_window(at("2026-12-16 23:20")) is None
    assert gold.spread_window(at("2026-12-16 15:00")) is None
    now = at("2026-12-16 15:00:30")
    c5, c15 = uptrend_with_bounce(now)
    last = c5[-1]
    c5[-1] = Candle(last.at, last.o, last.h + 12, last.l, last.c)  # a 17-point candle with ATR near 3
    r = gold.read(now, c5, c15)
    assert r.state == "no-trade" and "Spread not likely wide" in r.reason
    c5, c15 = uptrend_with_bounce(at("2026-12-16 23:05:30"))
    assert "daily reopen" in gold.read(at("2026-12-16 23:05:30"), c5, c15).reason


def test_ladder_r():
    assert gold.ladder_r(0, -1) == -1.0
    assert gold.ladder_r(1, 0) == pytest.approx(0.6)  # 40% at 1.5R, rest out at entry
    assert gold.ladder_r(2, 1.5) == pytest.approx(0.6 + 0.75 + 0.45)  # rest stopped at the first target
    assert gold.ladder_r(3, 0) == pytest.approx(0.6 + 0.75 + 1.2)


def test_outcome():
    t0 = at("2026-12-16 15:00")
    sig = {"candle_at": t0, "side": "buy", "entry": 100.0, "stop": 95.0, "tp1": 107.5, "tp2": 112.5, "tp3": 120.0}
    c = lambda m, h, l, cl=100: Candle(t0 + timedelta(minutes=m), 100, h, l, cl)  # noqa: E731
    T = lambda m: t0 + timedelta(minutes=m)  # noqa: E731
    assert gold.outcome(sig, [c(5, 101, 94)], T(10)) == ("stop", T(5), -1.0)
    assert gold.outcome(sig, [c(5, 108, 99), c(10, 104, 99.5)], T(15)) == ("tp1", T(10), pytest.approx(0.6))
    assert gold.outcome(sig, [c(5, 113, 101), c(10, 110, 107)], T(15)) == ("tp2", T(10), pytest.approx(1.8))
    assert gold.outcome(sig, [c(5, 113, 101), c(10, 121, 110)], T(15)) == ("tp3", T(10), pytest.approx(2.55))
    assert gold.outcome(sig, [c(5, 108, 96)], T(10)) is None  # past the first target, stop now at entry
    assert gold.outcome(sig, [c(5, 108, 94)], T(10))[0] == "stop"  # target and stop in one candle: the stop
    res = gold.outcome(sig, [c(5, 102, 99, 102)], T(5 * 60))
    assert res[0] == "expired" and res[2] == pytest.approx(0.4)  # closed at 102: +2 points of a 5-point risk
    short = {**sig, "side": "sell", "stop": 105.0, "tp1": 92.5, "tp2": 87.5, "tp3": 80.0}
    assert gold.outcome(short, [c(5, 101, 92)], T(10)) is None
    assert gold.outcome(short, [c(5, 101, 92), c(10, 100.5, 95)], T(15)) == ("tp1", T(10), pytest.approx(0.6))


def test_outcome_before_the_ladder():
    t0 = at("2026-12-16 15:00")
    sig = {"candle_at": t0, "side": "buy", "entry": 100.0, "stop": 95.0, "tp1": 105.0, "tp2": 110.0, "tp3": None}
    c = lambda m, h, l: Candle(t0 + timedelta(minutes=m), 100, h, l, 100)  # noqa: E731
    assert gold.outcome(sig, [c(5, 101, 94)], t0 + timedelta(minutes=10)) == ("stop", t0 + timedelta(minutes=5), -1.0)
    assert gold.outcome(sig, [c(5, 106, 99), c(10, 111, 101)], t0 + timedelta(minutes=15))[:2] == ("tp2", t0 + timedelta(minutes=10))


def test_backtest_replays_a_signal():
    from desk_worker import backtest

    now = at("2026-12-16 15:00:30")
    c5, c15 = uptrend_with_bounce(now)
    last = c5[-1]
    after = [Candle(last.at + timedelta(minutes=5 * k), 3652, 3652 + 4 * k, 3650 + 4 * k, 3652 + 4 * k) for k in range(1, 12)]
    trades = backtest.replay(c5 + after, c15)
    assert trades and trades[0].signal["side"] == "buy" and trades[0].result == "tp3"
    assert trades[0].net(0) == pytest.approx(2.55)
    assert "signals" in backtest.summary(trades)[0]


def test_outcome_ignores_candles_after_four_hours():
    t0 = at("2026-12-16 15:00")
    sig = {"candle_at": t0, "side": "buy", "entry": 100.0, "stop": 95.0, "tp1": 107.5, "tp2": 112.5, "tp3": 120.0}
    drift = [Candle(t0 + timedelta(minutes=5 * k), 100, 101, 99.5, 101) for k in range(1, 48)]  # 4 hours of nothing
    late_stop = Candle(t0 + timedelta(minutes=5 * 49), 100, 100, 90, 91)
    res = gold.outcome(sig, drift + [late_stop], t0 + timedelta(days=2))
    assert res[0] == "expired" and res[1] == t0 + timedelta(minutes=5, hours=4) and res[2] == pytest.approx(0.2)
    assert gold.outcome(sig, drift[:10], t0 + timedelta(hours=1)) is None  # still open


def scaled(cs: list[Candle], now: datetime, time_k: float, price_k: float) -> list[Candle]:
    """The same chart stretched: `time_k` times longer candles and `price_k` times bigger moves around 3650."""
    sc = lambda p: 3650 + (p - 3650) * price_k  # noqa: E731
    return [Candle(now - (now - c.at) * time_k, sc(c.o), sc(c.h), sc(c.l), sc(c.c)) for c in cs]


def test_15_minute_frame_reads_the_same_setup_at_its_own_scale():
    now = at("2026-12-16 15:00:30")
    c5, c15 = uptrend_with_bounce(now)
    f = gold.FRAMES["15min"]
    r = gold.read(now, scaled(c5, now, 3, 2), scaled(c15, now, 4, 2), None, f)
    assert r.state == "signal", r.reason
    s = r.signal
    assert s["timeframe"] == "15min" and s["setup"] == "Support bounce"
    assert f.base_risk <= s["risk"] <= f.max_risk
    assert any(g["name"].startswith("15-minute ATR") for g in r.gates)
    # too big for the 15-minute stop limit: watching, not a signal
    r = gold.read(now, scaled(c5, now, 3, 3.5), scaled(c15, now, 4, 3.5), None, f)
    assert r.state == "watching" and r.signal is None


def test_5_minute_frame_is_unchanged():
    assert gold.FRAMES["5min"].tol == pytest.approx(gold.NEAR_LEVEL / 2)
    now = at("2026-12-16 15:00:30")
    c5, c15 = uptrend_with_bounce(now)
    assert gold.read(now, c5, c15).signal["timeframe"] == "5min"


def test_aggregate_makes_closed_hourly_candles():
    now = at("2026-12-16 15:20")
    cs = series(at("2026-12-16 13:00"), 15, [3600 + i for i in range(9)])  # 13:00 .. 15:00
    h = gold.aggregate(cs, 60, now)
    assert [c.at.hour for c in h] == [13, 14]  # 15:00 has not closed
    assert h[0].o == cs[0].o and h[0].c == cs[3].c
    assert h[0].h == max(c.h for c in cs[:4]) and h[0].l == min(c.l for c in cs[:4])
    h4 = gold.aggregate(cs, 240, at("2026-12-16 16:00"))
    assert [c.at.hour for c in h4] == [12]  # 12:00-16:00 UTC bucket, from what it has


def test_windows_in_ist():
    w = {"on": True, "from": "13:30", "to": "18:30"}  # London hours in IST
    assert gold.in_window(at("2026-12-16 08:00"), w)  # 13:30 IST
    assert not gold.in_window(at("2026-12-16 13:00"), w)  # 18:30 IST: the end is excluded
    assert not gold.in_window(at("2026-12-16 07:59"), w)
    night = {"on": True, "from": "22:00", "to": "02:00"}  # runs past midnight
    assert gold.in_window(at("2026-12-16 19:00"), night)  # 00:30 IST
    assert not gold.in_window(at("2026-12-16 21:00"), night)  # 02:30 IST
    assert gold.in_window(at("2026-12-16 03:00"), {"on": True, "from": "00:00", "to": "00:00"})  # all day
    assert not gold.in_window(at("2026-12-16 08:00"), {**w, "on": False})
    assert gold.window_text(w) == "13:30-18:30 IST" and gold.window_text(gold.DEFAULT_WINDOWS["5min"]) == "all day"


def test_windows_fill_defaults():
    assert gold.windows(None) == gold.DEFAULT_WINDOWS
    w = gold.windows({"15min": {"on": True, "from": "13:30", "to": "18:30"}, "1h": {"on": True, "from": "bad"}, "x": 1})
    assert w["5min"] == gold.DEFAULT_WINDOWS["5min"]
    assert w["15min"] == {"on": True, "from": "13:30", "to": "18:30"}
    assert w["1h"] == {"on": True, "from": "00:00", "to": "00:00"}


def test_backtest_per_frame_and_by_ist_hours():
    from desk_worker import backtest

    now = at("2026-12-16 15:00:30")
    c5, c15 = uptrend_with_bounce(now)
    sig, filt = scaled(c5, now, 3, 2), scaled(c15, now, 4, 2)
    last = sig[-1]
    after = [Candle(last.at + timedelta(minutes=15 * k), 3654, 3654 + 8 * k, 3652 + 8 * k, 3654 + 8 * k) for k in range(1, 12)]
    trades = backtest.replay_frame(gold.FRAMES["15min"], sig + after, filt, sig + after)
    assert trades and trades[0].signal["timeframe"] == "15min" and trades[0].result == "tp3"
    res = backtest.frame_result(trades)
    assert res["n"] == len(trades) and len(res["hours"]) == 8
    ist = (trades[0].signal["candle_at"] + timedelta(minutes=15)).astimezone(gold.IST).hour
    row = res["hours"][ist // 3]
    assert row["n"] >= 1 and row["from"] == f"{ist // 3 * 3:02d}:00"
    assert sum(r["n"] for r in res["hours"]) == res["n"]
