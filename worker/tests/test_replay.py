"""The nightly gold replay: joining up the price history, when it runs, and what it saves."""

from datetime import datetime, timedelta, timezone

import pytest

from desk_worker import gold, replay
from desk_worker.gold import Candle

NOW = datetime(2026, 12, 22, 22, 10, tzinfo=timezone.utc)
STEP = timedelta(minutes=15)
FIRST = NOW.replace(minute=0) - timedelta(days=300)


class Feed:
    """Answers like Twelve Data: the last `count` closed candles up to `end`."""

    def __init__(self):
        self.asked = []

    def __call__(self, interval, count, end, now=NOW):
        self.asked.append(count)
        n = int((min(end, now - STEP) - FIRST) / STEP)
        return [Candle(FIRST + STEP * i, 1, 2, 0, 1) for i in range(max(0, n - count + 1), n + 1)]


def joined(cs):
    return all(b.at - a.at == STEP for a, b in zip(cs, cs[1:]))


def test_history_pages_back_then_asks_only_for_what_is_new(tmp_path):
    path, feed = tmp_path / "h" / "15min.json", Feed()
    cs, used = replay.history(path, 15, NOW, feed, lambda s: None)
    assert joined(cs) and used == 5 and cs[-1].at + STEP <= NOW < cs[-1].at + 2 * STEP
    assert timedelta(0) <= cs[0].at - (NOW - timedelta(days=replay.DAYS)) < STEP
    later, feed = NOW + timedelta(days=3), Feed()
    more, used = replay.history(path, 15, later, lambda i, c, e: feed(i, c, e, later), lambda s: None)
    assert used == 1 and feed.asked[0] < 310 and joined(more) and more[-1].at + STEP <= later < more[-1].at + 2 * STEP
    assert len(more) == len(cs)  # the oldest three days went


def test_a_stopped_download_keeps_no_hole(tmp_path):
    path, feed = tmp_path / "15min.json", Feed()

    def broken(*a):
        if len(feed.asked) == 2:
            raise gold.GoldApiError("Twelve Data 429")
        return feed(*a)

    with pytest.raises(gold.GoldApiError):
        replay.history(path, 15, NOW, broken, lambda s: None)
    assert replay.load(path) == []


def test_due_after_the_close_once_a_day():
    t = lambda s: datetime.fromisoformat(s + "+00:00")  # noqa: E731
    monday = {"at": "2026-12-21T22:06:00+00:00"}
    assert replay.due(t("2026-12-26T12:00"), None)  # never run: at once, also on a Saturday
    assert not replay.due(t("2026-12-22T21:00"), monday)  # gold is still open
    assert replay.due(t("2026-12-22T22:06"), monday)
    assert replay.due(t("2026-12-23T01:00"), monday)  # still Tuesday evening in New York
    assert not replay.due(t("2026-12-22T22:20"), {"at": "2026-12-22T22:06:00+00:00"})
    assert not replay.due(t("2026-12-26T23:00"), monday)
    assert not replay.due(t("2026-12-22T22:20"), monday, t("2026-12-22T22:06"))  # failed 14 minutes ago


def test_rows_count_the_spread_and_the_context():
    from .test_gold import uptrend_with_bounce

    now = datetime(2026, 12, 16, 15, 0, 30, tzinfo=timezone.utc)
    c5, c15 = uptrend_with_bounce(now)
    last = c5[-1]
    after = [Candle(last.at + timedelta(minutes=5 * k), 3652, 3652 + 4 * k, 3650 + 4 * k, 3652 + 4 * k) for k in range(1, 12)]
    rows, frames = replay.rows(c5 + after, c15, now + timedelta(hours=1))
    r = rows[0]
    assert (r["timeframe"], r["side"], r["result"], r["awake"], r["with_trend"]) == ("5min", "buy", "tp3", True, True)
    assert r["pnl_usd"] == pytest.approx(2.55 * r["risk"] - 0.22, abs=0.01) and r["ist_block"] == "18:00-21:00"
    assert frames["5min"]["n"] == len([x for x in rows if x["timeframe"] == "5min"])


def test_an_error_never_holds_the_key(monkeypatch):
    saved = {}

    class DB:
        def __init__(self, *a): ...
        def rollback(self): ...
        def commit(self): ...
        def close(self): ...
        def add_gold_credits(self, *a): ...
        def fail_gold_replay(self, at, error): saved["error"] = error

    def get(*a, **k):
        raise replay.requests.ConnectionError("https://api.twelvedata.com/?apikey=SECRET")

    for k in ("DATABASE_URL", "DESK_USER_ID"):
        monkeypatch.setenv(k, "x")
    monkeypatch.setenv("TWELVE_DATA_API_KEY", "SECRET")
    monkeypatch.setattr(replay, "DeskDB", DB)
    monkeypatch.setattr(replay.requests, "get", get)
    monkeypatch.setenv("GOLD_HISTORY_DIR", "/nonexistent")
    assert replay.main() == 1 and saved["error"] == "ConnectionError: "
