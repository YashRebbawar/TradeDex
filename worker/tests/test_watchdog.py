import gzip
import json
from datetime import date, datetime, time, timedelta, timezone
from decimal import Decimal as D

from desk_worker import watchdog as w
from desk_worker.backup import write_backup
from desk_worker.main import backup_due, sessions_from_calendar
from desk_worker.trade_builder import NY

UTC = timezone.utc
NOW = datetime(2026, 12, 17, 15, 0, tzinfo=UTC)


def test_sync_failing_only_after_ten_quiet_minutes():
    assert w.sync_failing(NOW, NOW - timedelta(minutes=5), "HTTPError: 500") is None
    assert w.sync_failing(NOW, NOW - timedelta(minutes=30), None) is None
    inc = w.sync_failing(NOW, NOW - timedelta(minutes=11), "HTTPError: 500")
    assert inc.kind == "sync_failing" and inc.severity == "critical" and "14:49 UTC" in inc.message
    assert "yet" in w.sync_failing(NOW, None, "boom").message


def test_position_gaps_in_plain_words():
    desk = {(True, "IBIT"): D(145), (True, "NVDA"): D(10)}
    broker = {(True, "IBIT"): D(145), (True, "NVDA"): D(5), (False, "TSLA"): D(3), (True, "AMD"): D(0)}
    assert w.position_gaps(desk, broker) == [
        "NVDA (paper): the desk shows 10 shares, the broker holds 5",
        "TSLA (live): the broker holds 3 shares the desk has no trade for",
    ]
    assert w.position_gaps({(True, "X"): D(1)}, {}) == ["X (paper): the desk shows 1 shares open but the broker holds none"]
    assert w.position_gaps(desk, dict(desk)) == []


def test_mismatch_waits_for_the_same_gap_to_last():
    t = w.MismatchTracker()
    gaps = ["X (paper): the broker holds 1 shares the desk has no trade for"]
    assert t.check(NOW, gaps) is None
    assert t.check(NOW + timedelta(minutes=2), gaps) is None
    assert t.check(NOW + timedelta(minutes=3), gaps).kind == "position_mismatch"
    # A different gap starts the clock again; a clean check clears it.
    assert t.check(NOW + timedelta(minutes=4), gaps + ["Y"]) is None
    assert t.check(NOW + timedelta(minutes=5), []) is None
    assert t.first_seen is None


def test_open_after_flat_by():
    pos = {(True, "IBIT"): D(145)}
    at = lambda h, m: datetime(2026, 12, 17, h, m, tzinfo=NY)
    assert w.open_after_flat_by(at(15, 51), time(15, 50), time(16, 0), pos) is None  # inside the grace
    inc = w.open_after_flat_by(at(15, 52), time(15, 50), time(16, 0), pos)
    assert inc.severity == "critical" and "8 min to the close" in inc.message and "IBIT 145 (paper)" in inc.message
    assert w.open_after_flat_by(at(15, 52), time(15, 50), time(16, 0), {}) is None
    assert w.open_after_flat_by(at(16, 5), time(15, 50), time(16, 0), pos) is None  # after the close: nothing to do now
    # Early close: 10 minutes before 13:00 is the deadline, whatever flat-by says.
    assert "12:50" in w.open_after_flat_by(at(12, 53), time(15, 50), time(13, 0), pos).message


def test_plan_opens_new_and_closes_cleared_watched_kinds():
    inc = w.Incident("sync_failing", "critical", "x")
    new, cleared = w.plan([inc], {"position_mismatch", "worker_silent"}, {"sync_failing", "position_mismatch"})
    assert new == [inc] and cleared == {"position_mismatch"}  # worker_silent belongs to the database
    new, cleared = w.plan([inc], {"sync_failing"}, {"sync_failing"})
    assert new == [] and cleared == set()


def test_backup_keeps_fourteen(tmp_path):
    rows = {"trades": [{"id": "a", "qty": D(145), "entered_at": NOW, "date": date(2026, 12, 17)}]}
    for i in range(16):
        path, size = write_backup(rows, tmp_path, date(2026, 12, 1) + timedelta(days=i))
    files = sorted(p.name for p in tmp_path.glob("desk-*.json.gz"))
    assert len(files) == 14 and files[0] == "desk-2026-12-03.json.gz" and size > 0
    with gzip.open(path, "rt") as fh:
        doc = json.load(fh)
    assert doc["tables"]["trades"][0]["qty"] == "145" and doc["day"] == "2026-12-16"
    assert oct(path.stat().st_mode & 0o777) == "0o600"


def test_backup_after_the_close_once_a_day():
    after = datetime(2026, 12, 17, 22, 5, tzinfo=UTC)  # 17:05 New York
    assert backup_due(after, None)
    assert not backup_due(after, date(2026, 12, 17))
    assert not backup_due(datetime(2026, 12, 17, 21, 55, tzinfo=UTC), None)


def test_sessions_from_alpaca_calendar():
    rows = [{"date": "2026-12-24", "open": "09:30", "close": "13:00"}, {"date": "2026-12-23", "open": "09:30", "close": "16:00"}]
    s = sessions_from_calendar(rows)
    assert s[0][0] == date(2026, 12, 23)
    assert s[1][2].astimezone(UTC) == datetime(2026, 12, 24, 18, 0, tzinfo=UTC)


def test_stays_awake_from_the_winter_wake_up_until_the_window():
    from desk_worker.main import active, stay_awake

    winter_wake = datetime(2026, 12, 18, 7, 55, tzinfo=UTC)  # 02:55 New York
    assert not active(winter_wake) and stay_awake(winter_wake)
    assert not stay_awake(datetime(2026, 12, 18, 7, 25, tzinfo=UTC))  # 02:25: too early, let it sleep
    assert not stay_awake(datetime(2026, 12, 19, 12, 0, tzinfo=UTC))  # Saturday
