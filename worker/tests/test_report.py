import json
from datetime import date, datetime, timezone
from pathlib import Path
from zoneinfo import ZoneInfo

from desk_worker.report import break_kind, email_text, live_gate, r2, report_due, weekly_report

FIXTURE = Path(__file__).resolve().parents[2] / "tests" / "fixtures" / "weekly.json"
IST = ZoneInfo("Asia/Kolkata")


def _fixture():
    return json.loads(FIXTURE.read_text())


def _as_of(d):
    return datetime.fromisoformat(d["asOf"].replace("Z", "+00:00"))


def test_matches_the_app_report_exactly():
    d = _fixture()
    got = weekly_report(d["trades"], d["replays"], d["monday"], _as_of(d))
    assert json.loads(json.dumps(got)) == d["expected"]


def test_rounding_matches_javascript():
    assert r2(0.125) == 0.13  # Python's round() gives 0.12
    assert r2(-0.125) == -0.12  # Math.round rounds half up, toward +infinity


def test_break_kinds():
    assert break_kind("No stop set on AMD")["kind"] == "no-stop"
    assert break_kind("Risked $40 with a max of $25")["group"] == "limits"
    assert break_kind("Trade 4 of the day")["kind"] == "trades-per-day"
    assert break_kind("Held overnight")["group"] == "late-exit"
    assert break_kind("Something new") == {"kind": "other", "label": "Something new", "group": "other"}


def _paper(i, r, reviewed=True, exited="2026-10-01T15:00:00Z"):
    return {
        "id": f"g{i}", "planId": None, "symbol": "SPY", "setup": "s", "date": exited[:10],
        "enteredAt": exited, "exitedAt": exited, "exitReason": "target", "resultUsd": r * 10,
        "resultR": r, "ruleBreaks": [], "paper": True, "reviewedAt": exited if reviewed else None,
    }


def test_live_gate():
    now = datetime(2026, 12, 12, tzinfo=timezone.utc)
    assert live_gate([_paper(i, 0.5) for i in range(40)], now)["passed"]
    assert not live_gate([_paper(i, 0.5) for i in range(39)], now)["passed"]
    assert not live_gate([_paper(i, -0.5) for i in range(40)], now)["passed"]
    assert not live_gate([_paper(i, 0.5, exited="2026-12-01T15:00:00Z") for i in range(40)], now)["passed"]
    live = [{**_paper(i, 0.5), "paper": False} for i in range(40)]
    assert live_gate(live, now)["closed"] == 0


def test_report_due_saturday_morning_ist():
    friday_night = datetime(2026, 12, 11, 20, 0, tzinfo=timezone.utc)  # Sat 01:30 IST
    assert report_due(friday_night, None, IST) is None
    sat_8am = datetime(2026, 12, 12, 2, 30, tzinfo=timezone.utc)  # Sat 08:00 IST
    assert report_due(sat_8am, None, IST) == "2026-12-07"
    assert report_due(sat_8am, date(2026, 11, 30), IST) == "2026-12-07"
    assert report_due(sat_8am, date(2026, 12, 7), IST) is None
    sunday = datetime(2026, 12, 13, 10, 0, tzinfo=timezone.utc)  # missed Saturday: still sent
    assert report_due(sunday, date(2026, 11, 30), IST) == "2026-12-07"
    monday = datetime(2026, 12, 14, 10, 0, tzinfo=timezone.utc)
    assert report_due(monday, date(2026, 11, 30), IST) is None


def test_email_text_is_plain_and_honest():
    d = _fixture()
    r = weekly_report(d["trades"], d["replays"], d["monday"], _as_of(d))
    subject, body = email_text(r, "https://desk.example/")
    assert subject.startswith("Week of 2026-12-07")
    assert "PAPER" in body and "LIVE" in body
    assert "Live gate: 3 of 40" in body and "locked" in body
    assert "https://desk.example/review?week=2026-12-07" in body
    assert "Not financial advice." in body
    empty = weekly_report([], {}, "2026-12-07", _as_of(d))
    assert "No closed trades this week." in email_text(empty)[1]
