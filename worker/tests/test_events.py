from datetime import date, datetime, timedelta, timezone

import pytest

from desk_worker import events, gold
from desk_worker.events import FeedError, Macro, MacroEvent

from .test_gold import uptrend_with_bounce

UTC = timezone.utc


def at(s: str) -> datetime:
    return datetime.fromisoformat(s).replace(tzinfo=UTC)


def ts(s: str) -> int:
    return int(at(s).timestamp())


def test_parse_macro_keeps_tier_one_usd():
    data = {"currency": "USD", "data": [
        {"market_tier": 1, "announcement_datetime": ts("2026-12-23 13:30"), "release": "core_pce", "time_announced": True,
         "top_tier_for_currency": True, "name": "Core PCE", "calendar_event_id": "usd_core_pce_1", "source": "BEA"},
        {"market_tier": 2, "announcement_datetime": ts("2026-12-23 15:00"), "release": "consumer_confidence"},
        {"market_tier": 1, "announcement_datetime": "soon", "release": "gdp"},
        {"market_tier": 1, "announcement_datetime": ts("2026-12-22 05:00"), "event_type": "treasury_auction",
         "time_announced": False, "top_tier_for_currency": False, "name": "20-Year Bond Auction"},
    ]}
    ev = events.parse_macro(data)
    assert [e.kind for e in ev] == ["core_pce", "treasury_auction"]
    assert ev[0].at == at("2026-12-23 13:30") and ev[0].top and ev[0].time_known and ev[0].source == "BEA"
    assert ev[1].window() is None
    with pytest.raises(FeedError):
        events.parse_macro({"currency": "EUR", "data": []})


def ev(kind: str, when: str, top: bool = True, known: bool = True, name: str | None = None) -> MacroEvent:
    return MacroEvent(f"{kind}-{when}", at(when), known, name or kind, kind, top)


def test_windows():
    assert ev("inflation", "2027-01-13 13:30").window() == (at("2027-01-13 13:15"), at("2027-01-13 13:45"))
    assert ev("policy_rate", "2027-01-27 19:00").window() == (at("2027-01-27 18:30"), at("2027-01-27 20:00"))
    assert ev("policy_minutes", "2026-12-30 19:00", top=False).window() == (at("2026-12-30 18:55"), at("2026-12-30 19:15"))


def test_release_gate():
    cal = Macro([ev("inflation", "2027-01-13 13:30", name="CPI"), ev("policy_rate", "2027-01-27 19:00", name="Fed rate decision"),
                 ev("gdp", "2027-01-28 13:30", known=False, name="GDP")], at("2027-01-13 09:00"))
    g = events.release_gate(at("2027-01-13 13:20"), cal)
    assert not g["ok"] and "CPI at 08:30 ET" in g["detail"] and "08:15-08:45" in g["detail"]
    assert events.release_gate(at("2027-01-13 13:46"), cal)["ok"]
    g = events.release_gate(at("2027-01-13 10:00"), cal)
    assert g["ok"] and g["detail"].startswith("next: CPI at 08:30 ET")
    # 08:35 on a day with no top release is fine once the calendar is loaded
    assert events.release_gate(at("2027-01-14 13:35"), Macro(cal.events, at("2027-01-14 09:00")))["ok"]
    late = Macro(cal.events, at("2027-01-27 12:00"))
    assert not events.release_gate(at("2027-01-27 19:45"), late)["ok"]  # press conference
    assert events.release_gate(at("2027-01-27 20:00"), late)["ok"]
    # a top release with no time yet: the 08:25-08:45 window on its day
    day = Macro(cal.events, at("2027-01-28 09:00"))
    assert not events.release_gate(at("2027-01-28 13:30"), day)["ok"]
    assert events.release_gate(at("2027-01-28 14:00"), day)["ok"]


def test_release_gate_falls_back_without_a_fresh_calendar():
    g = events.release_gate(at("2026-12-16 13:35"), None)
    assert not g["ok"] and "unavailable" in g["detail"]
    stale = Macro([], at("2026-12-14 09:00"))
    assert not events.release_gate(at("2026-12-16 13:35"), stale)["ok"]
    assert events.release_gate(at("2026-12-16 13:35"), Macro([], at("2026-12-16 09:00")))["ok"]


def test_gold_reading_uses_the_calendar():
    now = at("2027-01-13 13:35:30")
    c5, c15 = uptrend_with_bounce(now)
    cal = Macro([ev("inflation", "2027-01-13 13:30", name="CPI")], at("2027-01-13 09:00"))
    r = gold.read(now, c5, c15, cal)
    assert r.state == "no-trade" and "Outside top US releases" in r.reason
    later = at("2027-01-13 15:00:30")
    c5, c15 = uptrend_with_bounce(later)
    assert gold.read(later, c5, c15, cal).state == "signal"


def test_parse_earnings():
    rows = events.parse_earnings([
        {"symbol": "gs", "date": "2027-01-19", "epsEstimated": 15.71},
        {"symbol": "UAL", "date": "2027-01-19", "epsEstimated": None},
        {"symbol": "", "date": "2027-01-19"},
        {"symbol": "BAD", "date": "someday"},
    ])
    assert rows == [{"symbol": "GS", "day": date(2027, 1, 19), "eps_estimate": 15.71},
                    {"symbol": "UAL", "day": date(2027, 1, 19), "eps_estimate": None}]
    with pytest.raises(FeedError):
        events.parse_earnings({"Error Message": "Invalid API KEY"})


class FakeResp:
    def __init__(self, code, body):
        self.status_code, self.body, self.text = code, body, str(body)

    def json(self):
        return self.body


class FakeSession:
    def __init__(self, resp):
        self.resp, self.calls = resp, []

    def get(self, url, params=None, timeout=None):
        self.calls.append((url, params))
        return self.resp


def test_fetch_earnings_hides_the_key_in_errors():
    s = FakeSession(FakeResp(402, "Restricted for key SECRETKEY"))
    with pytest.raises(FeedError) as e:
        events.fetch_earnings("SECRETKEY", date(2027, 1, 12), date(2027, 1, 26), s)
    assert "SECRETKEY" not in str(e.value)
    ok = FakeSession(FakeResp(200, [{"symbol": "JPM", "date": "2027-01-13"}]))
    assert events.fetch_earnings("K", date(2027, 1, 12), date(2027, 1, 26), ok)[0]["symbol"] == "JPM"
    assert ok.calls[0][1]["from"] == "2027-01-12" and ok.calls[0][1]["to"] == "2027-01-26"
