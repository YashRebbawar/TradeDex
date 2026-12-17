from decimal import Decimal as D

from desk_worker.alpaca import Alpaca


class FakeAlpaca(Alpaca):
    def __init__(self, orders):
        super().__init__("k", "s")
        self._orders = orders

    def _get(self, url, params=None):  # pragma: no cover - must never be reached
        raise AssertionError("no network in tests")


ENTRY = {
    "id": "o1", "side": "buy", "type": "limit", "symbol": "IBIT", "submitted_at": "2026-12-17T14:51:00Z",
    "legs": [
        {"id": "o2", "side": "sell", "type": "limit", "limit_price": "26.11", "parent_order_id": "o1"},
        {"id": "o3", "side": "sell", "type": "stop", "stop_price": "25.57", "parent_order_id": "o1"},
    ],
}


def test_legs_and_implied_plan_from_a_bracket():
    a = FakeAlpaca({"o1": ENTRY, "o2": ENTRY["legs"][0], "o3": ENTRY["legs"][1], "o4": {"side": "sell", "type": "market"}})
    assert [a.leg_of(a.order(i)) for i in ("o1", "o2", "o3", "o4")] == ["entry", "target", "stop", "manual"]
    plan = a.implied_plan("o1")
    assert (plan.date, plan.stop, plan.target, plan.setup) == ("2026-12-17", D("25.57"), D("26.11"), "untagged")


def test_activity_to_fill():
    a = FakeAlpaca({"o1": ENTRY})
    f = a.to_fill({"id": "a1", "order_id": "o1", "symbol": "IBIT", "side": "buy", "qty": "145", "price": "25.74",
                   "transaction_time": "2026-12-17T14:52:03.1Z"})
    assert (f.leg, f.qty, f.price, f.filled_at.isoformat()) == ("entry", D("145"), D("25.74"), "2026-12-17T14:52:03.100000+00:00")


def test_only_get_requests_exist():
    assert not any(hasattr(Alpaca, m) for m in ("post", "submit_order", "cancel_order", "_post", "_delete"))
