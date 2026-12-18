from datetime import datetime, time, timezone
from decimal import Decimal as D

from desk_worker.trade_builder import Fill, Limits, Plan, build_trades

LIMITS = Limits(
    max_loss_per_trade=D("50"),
    max_trades_per_day=3,
    entry_window_start=time(9, 45),
    entry_window_end=time(11, 30),
    flat_by=time(15, 50),
)


def at(hhmm: str, day: str = "2026-12-17") -> datetime:
    # December: New York is UTC-5.
    h, m = map(int, hhmm.split(":"))
    y, mo, d = map(int, day.split("-"))
    return datetime(y, mo, d, h + 5, m, tzinfo=timezone.utc)


def fill(i, side, qty, price, when, leg, order="o1", symbol="IBIT"):
    return Fill(f"f{i}", order, symbol, side, D(qty), D(price), when, leg)


IBIT_PLAN = Plan("p1", "IBIT", "2026-12-17", "opening-range breakout", D("25.75"), D("25.57"), D("26.11"), time(15, 50))


def test_ibit_target_hit_is_measured_in_r():
    fills = [fill(1, "buy", 145, "25.74", at("9:52"), "entry"), fill(2, "sell", 145, "26.11", at("11:10"), "target", "o2")]
    [t] = build_trades(fills, [IBIT_PLAN], LIMITS)
    assert t.plan == IBIT_PLAN
    assert t.result_usd == D("53.65")
    assert t.result_r == D("2.18")
    assert t.exit_reason == "target"
    assert t.rules_followed is True and t.rule_breaks == []


def test_open_trade_has_no_result_and_flags_flat_by_once_past_it():
    fills = [fill(1, "buy", 145, "25.74", at("9:52"), "entry")]
    [t] = build_trades(fills, [IBIT_PLAN], LIMITS, now=at("12:00"))
    assert t.exit_price is None and t.result_r is None and t.rules_followed is None
    [late] = build_trades(fills, [IBIT_PLAN], LIMITS, now=at("15:55"))
    assert "Held past the flat-by time" in late.rule_breaks


def test_partial_exits_average_and_close_when_flat():
    fills = [
        fill(1, "buy", 100, "10.00", at("10:00"), "entry", symbol="X"),
        fill(2, "buy", 100, "10.20", at("10:01"), "entry", symbol="X"),
        fill(3, "sell", 50, "10.60", at("10:30"), "manual", "o2", symbol="X"),
        fill(4, "sell", 150, "10.80", at("15:51"), "flatten", "o3", symbol="X"),
    ]
    plan = Plan(None, "X", "2026-12-17", "level", D("10.10"), D("9.80"), D("10.70"))
    [t] = build_trades(fills, [plan], LIMITS)
    assert t.qty == D("200") and t.entry_price == D("10.1000") and t.exit_price == D("10.7500")
    assert t.result_usd == D("130.00")
    assert t.result_r == D("2.17")
    assert t.exit_reason == "flat-by"
    assert "Held past the flat-by time" in t.rule_breaks
    assert any("over the $50.00 limit" in b for b in t.rule_breaks)


def test_no_plan_means_no_r_and_a_rule_break():
    fills = [fill(1, "buy", 10, "338", at("12:10"), "entry", symbol="TSLA"), fill(2, "sell", 10, "334.6", at("12:40"), "manual", "o2", symbol="TSLA")]
    [t] = build_trades(fills, [], LIMITS)
    assert t.result_r is None and t.result_usd == D("-34.00")
    assert t.rule_breaks == ["No stop set", "Entered outside the entry window"]


def test_bracket_legs_stand_in_for_a_missing_plan():
    fills = [fill(1, "buy", 145, "25.74", at("9:52"), "entry"), fill(2, "sell", 145, "25.50", at("10:20"), "stop", "o2")]
    implied = {"o1": Plan(None, "IBIT", "2026-12-17", "untagged", None, D("25.57"), D("26.11"))}
    [t] = build_trades(fills, [], LIMITS, implied=implied)
    assert t.exit_reason == "stop"
    assert t.result_r == D("-1.41")
    assert t.rule_breaks == ["Exit below the stop: lost 1.41R"]


def test_two_round_trips_are_two_trades_with_stable_ids_and_a_day_limit():
    fills = []
    for n in range(4):
        fills += [
            fill(2 * n, "buy", 10, "10", at(f"10:{10 * n:02d}"), "entry", f"b{n}", "X"),
            fill(2 * n + 1, "sell", 10, "10.5", at(f"10:{10 * n + 5:02d}"), "target", f"s{n}", "X"),
        ]
    trades = build_trades(fills, [], LIMITS)
    assert len(trades) == 4
    assert trades[0].id == build_trades(fills, [], LIMITS)[0].id
    assert "Trade 4 of the day, over the limit of 3" in trades[3].rule_breaks


def test_sell_without_an_open_buy_is_ignored():
    assert build_trades([fill(1, "sell", 5, "10", at("10:00"), "manual")], [], LIMITS) == []


def test_paper_and_live_positions_in_one_symbol_stay_apart():
    live = lambda f: Fill(f.broker_fill_id, f.broker_order_id, f.symbol, f.side, f.qty, f.price, f.filled_at, f.leg, False)  # noqa: E731
    fills = [
        fill(1, "buy", 145, "25.74", at("9:52"), "entry"),
        live(fill(2, "buy", 10, "25.80", at("9:53"), "entry", "o9")),
        fill(3, "sell", 145, "26.11", at("11:10"), "target", "o2"),
    ]
    trades = build_trades(fills, [IBIT_PLAN], LIMITS, now=at("12:00"))
    paper = next(t for t in trades if t.paper)
    real = next(t for t in trades if not t.paper)
    assert paper.qty == D("145") and paper.exit_price == D("26.1100")
    assert real.qty == D("10") and real.exit_price is None
