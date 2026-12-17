from datetime import datetime, timezone

from desk_worker.news import dedupe, from_alpaca, parse_sec_atom, sec_user_agent, tag

ATOM = b"""<?xml version="1.0" encoding="ISO-8859-1" ?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <company-info><conformed-name>EXAMPLE CORP</conformed-name></company-info>
  <entry>
    <category label="form type" scheme="https://www.sec.gov/" term="8-K"/>
    <content type="text/xml">
      <accession-number>0000000000-26-000123</accession-number>
      <filing-type>8-K</filing-type>
      <form-name>Current report</form-name>
      <items-desc>items 2.02 and 9.01</items-desc>
    </content>
    <link href="https://www.sec.gov/Archives/edgar/data/1/000000000026000123/index.htm" rel="alternate" type="text/html"/>
    <updated>2026-10-19T08:01:02-04:00</updated>
  </entry>
</feed>"""

WATCH = {"EXMP": "Example Corp", "OTHR": "Other Things"}


def test_sec_filing_is_read_and_flagged():
    items = tag(parse_sec_atom(ATOM, "EXMP"), WATCH)
    assert len(items) == 1
    f = items[0]
    assert f["title"] == "EXAMPLE CORP filed a 8-K: earnings results"
    assert f["important"] and f["items"] == ["2.02", "9.01"]
    assert f["tags"][0] == "earnings"
    assert f["time"] == datetime(2026, 10, 19, 12, 1, 2, tzinfo=timezone.utc)


def test_alpaca_headlines_are_tagged_and_touch_watched_names():
    raw = [
        {"id": 1, "headline": "Example Corp upgraded; price target raised", "summary": "", "url": "https://x/1",
         "created_at": "2026-10-19T12:00:00Z", "symbols": ["EXMP", "ZZZ"], "source": "benzinga"},
        {"id": 2, "headline": "Unwatched name", "url": "https://x/2", "created_at": "2026-10-19T12:00:00Z", "symbols": ["ZZZ"]},
        {"id": 3, "headline": "Other Things faces lawsuit over (EXMP) merger deal", "url": "https://x/3",
         "created_at": "2026-10-19T13:00:00Z", "symbols": ["OTHR"]},
    ]
    items = tag(from_alpaca(raw, WATCH), WATCH)
    assert [i["ticker"] for i in items] == ["EXMP", "OTHR"]
    assert items[0]["tags"] == ["analyst"]
    assert items[1]["touches"] == ["EXMP", "OTHR"]
    assert set(items[1]["tags"]) >= {"legal", "deal"}


def test_one_item_per_story():
    t = datetime(2026, 10, 19, tzinfo=timezone.utc)
    a = {"id": "a", "link": "https://x/1", "title": "Same story!", "time": t, "touches": ["EXMP"]}
    b = {"id": "b", "link": "https://x/2", "title": "same story", "time": t, "touches": ["OTHR"]}
    out = dedupe([a, b])
    assert len(out) == 1 and out[0]["touches"] == ["EXMP", "OTHR"]


def test_sec_needs_a_real_contact():
    assert sec_user_agent("", "you@example.com", "Desk me@mail.test") == "Desk me@mail.test"
    assert sec_user_agent("no email here") is None
