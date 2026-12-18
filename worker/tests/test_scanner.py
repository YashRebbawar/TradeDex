from datetime import date, datetime, time, timedelta

from desk_worker.scanner import (
    Bar,
    Name,
    bars_from_alpaca,
    daily_closes,
    daily_due,
    find_setups,
    load_universe,
    orb_due,
    orb_hit,
    orb_window,
    rsi,
    scan_daily,
    scan_orb,
    session_bars,
    slot,
    usable,
)
from desk_worker.trade_builder import NY

DAY = date(2026, 10, 19)  # a Monday


def ny(d: date, hh: int, mm: int) -> datetime:
    return datetime(d.year, d.month, d.day, hh, mm, tzinfo=NY)


def daily(closes: list[float], end: date = date(2026, 10, 16), vol: float = 2_000_000) -> list[Bar]:
    out, d = [], end
    days = []
    while len(days) < len(closes):
        if d.weekday() < 5:
            days.append(d)
        d -= timedelta(days=1)
    for d, c in zip(reversed(days), closes):
        out.append(Bar(datetime(d.year, d.month, d.day, tzinfo=NY), c, c, c, c, vol))
    return out


def five(closes: list[tuple[float, float, float]], vols: list[float] | None = None, d: date = DAY) -> list[Bar]:
    """(high, low, close) per 5-minute bar from 9:30."""
    vols = vols or [1000] * len(closes)
    return [Bar(slot(d, k), c, h, lo, c, v) for k, ((h, lo, c), v) in enumerate(zip(closes, vols))]


def test_universe_has_enough_names_for_the_gate():
    u = load_universe()
    assert len(u) >= 200
    assert u["IBIT"].sector == "ETF"
    assert all(n.sector for n in u.values())


def test_rsi_is_wilder():
    assert rsi([1.0] * 10) is None
    up = [float(i) for i in range(1, 30)]
    assert rsi(up) == 100.0
    down = [float(30 - i) for i in range(29)]
    assert rsi(down) < 1


def test_breakout_and_reclaim_on_closes():
    flat = [100.0] * 29
    tags, nums = find_setups(flat + [101.0])
    assert "breakout_20d" in tags
    assert nums["high20"] == 100.0
    # under the 20-day average yesterday, above it today
    c = [100.0] * 20 + [99.0] * 9 + [101.0]
    assert "reclaim_ma20" in find_setups(c)[0]


def test_bull_flag_needs_a_run_then_a_tight_range():
    c = [100.0] * 14 + [100 + 2 * i for i in range(1, 12)] + [121.0, 120.5, 121.5, 120.8, 121.2]
    tags, nums = find_setups(c)
    assert nums["run_pct"] > 10 and nums["range5_pct"] < 5
    assert "bull_flag" in tags


def test_oversold_and_bounce():
    falling = [100.0 - 2 * i for i in range(30)]
    assert "oversold" in find_setups(falling)[0]
    bounce = falling + [falling[-1] + 1]
    assert "oversold_bounce" in find_setups(bounce)[0]


def test_daily_closes_leave_out_today_until_the_close():
    bars = daily([100.0] * 3, end=DAY)
    assert len(daily_closes(bars, ny(DAY, 8, 0))) == 2
    assert len(daily_closes(bars, ny(DAY, 16, 5))) == 3


def test_scan_daily_counts_and_liquidity():
    names = {s: Name(s, s, "Technology") for s in ("BRK", "THIN", "CHEAP", "NEW", "GONE")}
    data = {
        "BRK": daily([100.0] * 29 + [101.0]),
        "THIN": daily([100.0] * 29 + [101.0], vol=10),
        "CHEAP": daily([3.0] * 30),
        "NEW": daily([50.0] * 10),
    }
    hits, counts = scan_daily(data, names, ny(DAY, 8, 0))
    assert [h["symbol"] for h in hits] == ["BRK"]
    assert hits[0]["setups"] == ["breakout_20d"] and hits[0]["sector"] == "Technology"
    assert counts == {"requested": 5, "fetched": 4, "illiquid": 2, "short": 1, "scanned": 1, "hits": 1}


def test_orb_hit_is_the_first_close_above_the_range_high():
    bars = five([(10.2, 10.0, 10.1), (10.3, 10.1, 10.2), (10.25, 10.1, 10.2),  # range 10.00 to 10.30
                 (10.35, 10.2, 10.3),  # touches above, closes at the high: not yet
                 (10.5, 10.3, 10.45)], vols=[100, 100, 100, 100, 300])
    h = orb_hit(bars, 3)
    assert h is not None
    assert (h["orHigh"], h["orLow"], h["price"], h["at"], h["barStart"]) == (10.3, 10.0, 10.45, "09:55", "09:50")
    assert h["volRatio"] == 3.0
    assert h["pctOver"] == round((10.45 / 10.3 - 1) * 100, 2)


def test_a_missing_bar_makes_the_chart_unusable():
    full = five([(10, 9, 9.5)] * 4)
    cutoff = ny(DAY, 9, 50)
    assert usable(session_bars(full, DAY, cutoff), DAY, cutoff, 3)
    gap = full[:2] + full[3:]
    assert not usable(session_bars(gap, DAY, cutoff), DAY, cutoff, 3)


def test_bar_in_progress_is_not_used():
    bars = five([(10, 9, 9.5)] * 5)  # the 9:50 bar ends at 9:55
    assert len(session_bars(bars, DAY, ny(DAY, 9, 53))) == 4


def test_scan_orb_end_to_end():
    names = {s: Name(s, s, "ETF") for s in ("UP", "FLAT", "GAP")}
    up = five([(10.2, 10.0, 10.1), (10.3, 10.1, 10.2), (10.25, 10.1, 10.2), (10.5, 10.3, 10.45)])
    flat = five([(10.2, 10.0, 10.1)] * 4)
    gap = up[:1] + up[2:]
    hits, counts = scan_orb({"UP": up, "FLAT": flat, "GAP": gap}, names, DAY, ny(DAY, 9, 50))
    assert [h["symbol"] for h in hits] == ["UP"]
    assert counts["fetched"] == 3 and counts["unusable"] == 1 and counts["scanned"] == 2


def test_orb_window_and_schedule():
    assert orb_window(ny(DAY, 9, 52))[1] == ny(DAY, 9, 50)
    for t in (ny(DAY, 9, 49), ny(date(2026, 10, 18), 10, 0), ny(date(2026, 12, 25), 10, 0), ny(DAY, 16, 1)):
        assert orb_due(t, None, time(11, 30)) is None
    assert orb_due(ny(DAY, 9, 50), None, time(11, 30)) == ny(DAY, 9, 50)
    assert orb_due(ny(DAY, 9, 53), ny(DAY, 9, 50), time(11, 30)) is None
    assert orb_due(ny(DAY, 9, 55), ny(DAY, 9, 50), time(11, 30)) == ny(DAY, 9, 55)
    assert orb_due(ny(DAY, 11, 35), None, time(11, 30)) is None


def test_daily_runs_once_a_trading_day_from_seven():
    assert not daily_due(ny(DAY, 6, 59), None)
    assert daily_due(ny(DAY, 7, 0), None)
    assert not daily_due(ny(DAY, 8, 0), DAY)
    assert not daily_due(ny(date(2026, 10, 17), 8, 0), None)


def test_bars_from_alpaca_read_new_york_time():
    b = bars_from_alpaca([{"t": "2026-10-19T13:45:00Z", "o": 1, "h": 2, "l": 0.5, "c": 1.5, "v": 10}])
    assert b[0].start == ny(DAY, 9, 45)


def test_alpaca_calendar_overrides_the_fixed_lists_where_it_reaches():
    from datetime import date as d
    from datetime import time as t

    from desk_worker import scanner

    rows = [{"date": "2026-12-21", "open": "09:30", "close": "16:00"},
            {"date": "2026-12-24", "open": "09:30", "close": "13:00"},
            {"date": "2026-12-28", "open": "09:30", "close": "16:00"}]
    try:
        cal = scanner.use_calendar(rows, d(2026, 12, 18), d(2027, 6, 1))
        assert cal.end == d(2026, 12, 28)  # nothing listed past the last day
        assert not scanner.trading_day(d(2026, 12, 22))  # missing from the calendar: closed
        assert scanner.trading_day(d(2026, 12, 21))
        assert scanner.session_close(d(2026, 12, 24)) == t(13, 0)
        assert not scanner.trading_day(d(2027, 1, 1))  # past the calendar: fixed list
    finally:
        scanner.use_calendar(None)
    assert scanner.trading_day(d(2026, 12, 22))
