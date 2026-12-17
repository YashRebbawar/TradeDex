"""Headlines and SEC 8-K filings for the tickers that matter today.

Tagging, de-duplication and the 8-K reading are trader-news's (news.py), kept as
they are. Headlines come from Alpaca's news feed (Benzinga, licensed with the
data plan) instead of Yahoo's RSS; filings from SEC EDGAR's company Atom feed,
which needs a User-Agent with a contact email (Settings, or SEC_USER_AGENT).

Headlines are leads, not facts. Nothing here trades on news.
"""

from __future__ import annotations

import json
import re
import time
import xml.etree.ElementTree as ET
from datetime import datetime, timezone

import requests

SEC_FEED = ("https://www.sec.gov/cgi-bin/browse-edgar?action=getcompany&CIK=%s&type=%s"
            "&dateb=&owner=include&count=%d&output=atom")
TICKERS_URL = "https://www.sec.gov/files/company_tickers.json"
PLACEHOLDER = "you@example.com"
MOVE_PCT = 3.0

ITEMS_8K = {
    "1.01": "material agreement", "1.02": "agreement ended", "1.03": "bankruptcy",
    "1.05": "cybersecurity incident", "2.01": "acquisition or sale of assets",
    "2.02": "earnings results", "2.03": "new debt", "2.04": "debt acceleration",
    "2.05": "restructuring costs", "2.06": "impairment", "3.01": "delisting notice",
    "3.02": "unregistered share sale", "3.03": "shareholder rights change",
    "4.01": "auditor change", "4.02": "past financials no longer reliable",
    "5.01": "change in control", "5.02": "director or officer change",
    "5.03": "bylaws or fiscal year change", "5.07": "shareholder vote results",
    "7.01": "Regulation FD disclosure", "8.01": "other events", "9.01": "exhibits",
}
IMPORTANT_ITEMS = {"1.03", "1.05", "2.02", "2.04", "2.06", "3.01", "4.02", "5.01", "5.02"}
KEYWORDS = [
    ("earnings", r"\bearnings\b|\bresults\b|\bEPS\b|\bguidance\b|\bforecast\b"),
    ("analyst", r"\bupgrade[sd]?\b|\bdowngrade[sd]?\b|price target|\boutperform\b|\bunderperform\b"),
    ("legal", r"\blawsuit\b|\bsued\b|\bprobe\b|\binvestigation\b|\bSEC charges\b|\bantitrust\b|\bjudge\b|\bcourt\b"),
    ("deal", r"\bacqui(?:re|res|red|sition)\b|\bmerger\b|\bbuyout\b|\btakeover\b|\bdeal\b"),
    ("capital", r"\bdividend\b|\bbuyback\b|\brepurchase\b|\bstock split\b|\boffering\b"),
    ("people", r"\bCEO\b|\bCFO\b|\bresign|\bsteps down\b|\bappoint"),
    ("risk", r"\brecall\b|\bbankrupt|\bdefault\b|\bdelist|\bhack|\bbreach\b|\boutage\b"),
    ("halt", r"\bhalt(?:s|ed)?\b|\btrading (?:pause|suspen)"),
    ("regulatory", r"\bFDA\b|\bapproval\b|\bapproves\b|\bclinical\b|\bFTC\b|\bDOJ\b"),
    ("macro", r"\bFed\b|\bFOMC\b|\bCPI\b|\binflation\b|\bjobs report\b|\bpayrolls\b|\btariffs?\b|\bfutures\b"),
]


def parse_time(value: str | None) -> datetime | None:
    if not value:
        return None
    try:
        d = datetime.fromisoformat(value.strip().replace("Z", "+00:00"))
    except ValueError:
        return None
    return (d if d.tzinfo else d.replace(tzinfo=timezone.utc)).astimezone(timezone.utc)


def sec_user_agent(*candidates: str | None) -> str | None:
    """The first candidate that names a real contact email, else None (filings are then skipped)."""
    for ua in candidates:
        ua = (ua or "").strip()
        if ua and "@" in ua and PLACEHOLDER not in ua:
            return ua
    return None


# ---------------------------------------------------------------- parsing

def from_alpaca(raw: list[dict], watch: dict[str, str]) -> list[dict]:
    """Alpaca news -> items, one per story, filed under the first watched symbol it names."""
    out = []
    for n in raw:
        syms = [s for s in (n.get("symbols") or []) if s in watch]
        if not syms or not n.get("url"):
            continue
        out.append({"id": f"alpaca:{n['id']}", "source": n.get("source") or "Benzinga", "kind": "headline",
                    "ticker": syms[0], "title": (n.get("headline") or "").strip(), "summary": (n.get("summary") or "").strip(),
                    "link": n["url"], "time": parse_time(n.get("created_at")), "symbols": syms})
    return out


def _local(tag: str) -> str:
    return tag.rsplit("}", 1)[-1]


def _text(el: ET.Element, name: str) -> str:
    for c in el.iter():
        if _local(c.tag) == name:
            return (c.text or "").strip()
    return ""


def parse_sec_atom(data: bytes | str, ticker: str) -> list[dict]:
    """EDGAR company filings Atom -> items."""
    root = ET.fromstring(data)
    company = ""
    for el in root.iter():
        if _local(el.tag) == "conformed-name":
            company = (el.text or "").strip()
            break
    out = []
    for entry in root.iter():
        if _local(entry.tag) != "entry":
            continue
        form = _text(entry, "filing-type")
        acc = _text(entry, "accession-number")
        items = re.findall(r"\d+\.\d+", _text(entry, "items-desc"))
        labels = [ITEMS_8K.get(i, "item " + i) for i in items if i != "9.01"]
        link = ""
        for c in entry.iter():
            if _local(c.tag) == "link":
                link = c.get("href", "")
        title = "%s filed a %s" % (company or ticker, form)
        if labels:
            title += ": " + ", ".join(labels)
        out.append({"id": "sec:" + acc, "source": "SEC EDGAR", "kind": "filing", "form": form,
                    "ticker": ticker, "title": title, "summary": _text(entry, "form-name"),
                    "items": items, "important": bool(set(items) & IMPORTANT_ITEMS),
                    "link": link, "time": parse_time(_text(entry, "updated"))})
    return out


def mention_patterns(watch: dict[str, str]) -> dict[str, re.Pattern]:
    pats = {}
    for t, name in watch.items():
        alts = [r"\(%s\)" % re.escape(t), r"\$%s\b" % re.escape(t),
                r"\b(?:NYSE|NASDAQ|Nasdaq)\s*:\s*%s\b" % re.escape(t)]
        if name and len(name) >= 4:
            alts.append(r"\b%s\b" % re.escape(name).replace(r"\ ", r"[\s-]"))
        pats[t] = re.compile("|".join(alts))
    return pats


def tag(items: list[dict], watch: dict[str, str]) -> list[dict]:
    """Which of your tickers each item touches, and what kind of news it is."""
    pats = mention_patterns(watch)
    for it in items:
        hay = "%s %s" % (it["title"], it.get("summary") or "")
        touches = {it["ticker"]} if it["ticker"] in watch else set()
        touches |= set(it.get("symbols") or [])
        for t, rx in pats.items():
            if rx.search(hay):
                touches.add(t)
        it["touches"] = sorted(touches)
        it["tags"] = [label for label, rx in KEYWORDS if re.search(rx, hay, re.I)]
        if it["kind"] == "filing" and "2.02" in it.get("items", []) and "earnings" not in it["tags"]:
            it["tags"].insert(0, "earnings")
    return items


def dedupe(items: list[dict]) -> list[dict]:
    """One item per story: same id, or same link, or same title the same day."""
    seen: dict[str, dict] = {}
    out = []
    for it in items:
        keys = [it["id"], it["link"],
                "%s|%s" % (re.sub(r"\W+", " ", it["title"].lower()).strip(), it["time"].date() if it["time"] else "")]
        hit = next((seen[k] for k in keys if k and k in seen), None)
        if hit is not None:
            for t in it.get("touches", []):
                if t not in hit["touches"]:
                    hit["touches"].append(t)
            hit["touches"].sort()
            continue
        for k in keys:
            if k:
                seen[k] = it
        out.append(it)
    return out


# ---------------------------------------------------------------- SEC fetching

class Sec:
    """EDGAR reads, a pause between calls, far under SEC's 10 requests a second."""

    def __init__(self, user_agent: str, pause: float = 0.15):
        self.s = requests.Session()
        self.s.headers.update({"User-Agent": user_agent, "Accept-Encoding": "gzip"})
        self.pause = pause
        self._last = 0.0
        self._ciks: dict[str, str] = {}
        self._ciks_day: str | None = None

    def _get(self, url: str) -> bytes:
        gap = time.time() - self._last
        if gap < self.pause:
            time.sleep(self.pause - gap)
        self._last = time.time()
        r = self.s.get(url, timeout=30)
        r.raise_for_status()
        return r.content

    def ciks(self, today: str) -> dict[str, str]:
        """ticker -> 10-digit CIK, from SEC's company_tickers.json, read once a day."""
        if self._ciks_day != today:
            data = json.loads(self._get(TICKERS_URL))
            self._ciks = {}
            for v in data.values():
                self._ciks.setdefault(v["ticker"].upper().replace("-", "."), str(v["cik_str"]).zfill(10))
            self._ciks_day = today
        return self._ciks

    def filings(self, cik: str, ticker: str, form: str = "8-K", count: int = 10) -> list[dict]:
        return parse_sec_atom(self._get(SEC_FEED % (cik, form, count)), ticker)
